import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Moving a scheduled quote's start date: the rules (locked after the first send, the client can't move
// it on the day), the lead's form on the quote page (the email's ?start=1#start link) and its route.
const scope = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({
    get: (n: string) => (scope.cookies.has(n) ? { name: n, value: scope.cookies.get(n)! } : undefined),
    has: (n: string) => scope.cookies.has(n),
    set: (n: string, v: string) => void scope.cookies.set(n, v),
    delete: (n: string) => void scope.cookies.delete(n),
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripe: () => { throw new Error("no Stripe in tests"); }, stripeEnabled: true }));
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "@/lib/db";
import { changeStartDate } from "@/lib/handoverJobs";
import { addDays, todayEt } from "@/lib/leadToClient";
import type { SalesQuote } from "@/lib/salesQuotes";
import { POST } from "@/app/api/quote/route";
import QuotePage from "@/app/quote/[token]/page";
import { makeAdmin, makeQuote, resetDb } from "./helpers";

const SITE = "https://labb.test";
const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(async () => {
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://billing.example.test";
  process.env.FREDDY_ONBOARDING_SECRET = "o".repeat(40);
  scope.headers = new Headers({ host: "labb.test", origin: SITE });
  scope.cookies = new Map();
  mail.sendMail.mockClear();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const TODAY = todayEt();
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const scheduled = (over: Partial<SalesQuote> = {}) =>
  makeQuote({
    status: "scheduled", flow: "lead-to-client", start_date: d(addDays(TODAY, 5)), signed_at: new Date(), signed_name: "Pat Tester",
    expires_on: d(addDays(TODAY, 30)),
    billing: { email: "billing@example.test", phone: "5015550100", bill: { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" }, ship: null },
    ...over,
  });
const startOf = async (id: string) => (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`)[0].start_date!.toISOString().slice(0, 10);
const staff = async () => { const a = await makeAdmin(); return { id: a.id, name: a.name }; };

describe("changeStartDate", () => {
  it("moves a scheduled quote's date and logs it; a client change sends no email", async () => {
    const { q, lead } = await scheduled();
    expect(await changeStartDate(q.id, addDays(TODAY, 10), "client")).toEqual({ ok: true });
    expect(await startOf(q.id)).toBe(addDays(TODAY, 10));
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail).join("\n")).toContain(`to ${addDays(TODAY, 10)}`);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("rejects dates outside today..today+90 and impossible dates", async () => {
    const { q } = await scheduled();
    for (const bad of ["2027-02-30", "x", addDays(TODAY, -1), addDays(TODAY, 91)]) {
      expect(await changeStartDate(q.id, bad, "client")).toEqual({ ok: false, error: "invalid_date" });
    }
    expect(await startOf(q.id)).toBe(addDays(TODAY, 5));
  });

  it("refuses after the first send, or while a send is claimed, for client and staff", async () => {
    const a = await scheduled({ handover_body: "{}" });
    expect(await changeStartDate(a.q.id, addDays(TODAY, 9), "client")).toEqual({ ok: false, error: "already_sent" });
    expect(await changeStartDate(a.q.id, addDays(TODAY, 9), await staff())).toEqual({ ok: false, error: "already_sent" });
    const b = await scheduled({ handover_claimed_at: new Date() });
    expect(await changeStartDate(b.q.id, addDays(TODAY, 9), await staff())).toEqual({ ok: false, error: "already_sent" });
  });

  it("refuses a quote that isn't scheduled", async () => {
    const { q } = await scheduled({ status: "started" });
    expect(await changeStartDate(q.id, addDays(TODAY, 9), await staff())).toEqual({ ok: false, error: "not_scheduled" });
    const c = await scheduled({ status: "signed", flow: "checkout" });
    expect(await changeStartDate(c.q.id, addDays(TODAY, 9), await staff())).toEqual({ ok: false, error: "not_scheduled" });
  });

  it("on the start day the client can't move it, staff can, and the lead gets the updated email", async () => {
    const { q, lead } = await scheduled({ start_date: d(TODAY) });
    expect(await changeStartDate(q.id, addDays(TODAY, 3), "client")).toEqual({ ok: false, error: "not_scheduled" });
    expect(await changeStartDate(q.id, addDays(TODAY, 3), await staff())).toEqual({ ok: true });
    expect(await startOf(q.id)).toBe(addDays(TODAY, 3));
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    const [to, subject, , text] = mail.sendMail.mock.calls[0] as [string, string, string, string];
    expect(to).toBe("billing@example.test");
    expect(subject).toContain("Your Labb account starts");
    expect(text).toContain("Nothing was charged");
    expect(lead.id).toBeTruthy();
  });
});

async function post(body: Record<string, string>) {
  const res = await POST(new Request(`${SITE}/api/quote`, {
    method: "POST",
    headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  }));
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.pathname + loc.search + loc.hash;
}

describe("POST /api/quote action=start-date", () => {
  it("moves the date and returns to the scheduled page", async () => {
    const { q } = await scheduled();
    expect(await post({ token: q.token, action: "start-date", start_date: addDays(TODAY, 12) })).toBe(`/quote/${q.token}?scheduled=1`);
    expect(await startOf(q.id)).toBe(addDays(TODAY, 12));
  });
  it("a bad date goes back to the form with an error", async () => {
    const { q } = await scheduled();
    expect(await post({ token: q.token, action: "start-date", start_date: "2027-02-30" })).toBe(`/quote/${q.token}?scheduled=1&e=start#start`);
    expect(await startOf(q.id)).toBe(addDays(TODAY, 5));
  });
  it("a locked quote goes back with the locked message", async () => {
    const { q } = await scheduled({ handover_body: "{}" });
    expect(await post({ token: q.token, action: "start-date", start_date: addDays(TODAY, 12) })).toBe(`/quote/${q.token}?scheduled=1&e=locked#start`);
  });
});

async function render(over: Partial<SalesQuote>, sp: Record<string, string> = {}) {
  const { q } = await scheduled(over);
  const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve(sp) }));
  expect(html).not.toMatch(/freddy/i);
  return html;
}

describe("quote page start-date form (the email's change-date link)", () => {
  it("a scheduled quote before its start day has the form at #start", async () => {
    const html = await render({}, { start: "1" });
    expect(html).toContain('id="start"');
    expect(html).toContain('value="start-date"');
    expect(html).toContain('name="start_date"');
    expect(html).toContain(`value="${addDays(TODAY, 5)}"`);
    expect(html).toContain("Change your start date");
  });
  it("shows the date and locked errors", async () => {
    expect(await render({}, { scheduled: "1", e: "start" })).toContain("Choose a start date from today to 90 days from now.");
    expect(await render({ handover_body: "{}" }, { scheduled: "1", e: "locked" })).toContain("can no longer be changed online");
  });
  it("no form on the start day, after the first send, or once started", async () => {
    for (const over of [{ start_date: d(TODAY) }, { handover_body: "{}" }, { status: "started" }] as Partial<SalesQuote>[]) {
      expect(await render(over, { start: "1" })).not.toContain('value="start-date"');
    }
    expect(await render({ start_date: d(TODAY) }, { start: "1" })).toContain("can no longer be changed online");
  });
});
