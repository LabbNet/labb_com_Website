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
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
function fakeFetch(answer: (init: RequestInit) => Response) {
  return vi.fn(async (_url: string, init: RequestInit) => answer(init)) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}
const echo = (init: RequestInit) => json(200, { start_date: JSON.parse(String(init.body)).start_date, order_release_on: null });
// A started quote: handed over at signing (LC-32), the start date still ahead.
const started = (over: Partial<SalesQuote> = {}) => scheduled({ status: "started", handover_body: "{}", started_at: new Date(), ...over });

describe("changeStartDate after the handover (LC-32, contract C5)", () => {
  // Review S1: changes for one quote run one at a time, so labb.com always ends on the billing system's date.
  it("two overlapping changes end with the same date here and in billing, whatever order the answers come in", async () => {
    const { q } = await started();
    let billing = "";
    let calls = 0;
    // The billing system applies each change when it arrives; the first answer comes back last.
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const n = ++calls;
      billing = JSON.parse(String(init.body)).start_date;
      const sent = billing;
      await new Promise((r) => setTimeout(r, n === 1 ? 150 : 5));
      return json(200, { start_date: sent, order_release_on: null });
    }) as unknown as typeof fetch;
    const by = await staff();
    const [a, b] = await Promise.all([
      changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), f),
      changeStartDate(q.id, addDays(TODAY, 20), by, new Date(), f),
    ]);
    expect([a, b]).toContainEqual({ ok: true });
    expect(await startOf(q.id)).toBe(billing);
    // The second change saw the date move under it and was refused instead of overwriting.
    expect(calls).toBe(1);
    expect([a, b]).toContainEqual({ ok: false, error: "try_later" });
  });

  // Review S-a: a change never waits on another one for the same quote. While one holds the quote, the next is
  // asked to try later at once, without calling the billing system or holding a connection.
  it("a second change while the first is still with the billing system returns try_later at once", async () => {
    const { q } = await started();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const inFirst = new Promise<void>((r) => { entered = r; });
    const first = vi.fn(async (_url: string, init: RequestInit) => {
      entered();
      await gate;
      return echo(init);
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const second = fakeFetch(echo);
    const by = await staff();
    const a = changeStartDate(q.id, addDays(TODAY, 10), by, new Date(), first);
    await inFirst;
    const t0 = Date.now();
    const b = await changeStartDate(q.id, addDays(TODAY, 20), by, new Date(), second);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(b).toEqual({ ok: false, error: "try_later" });
    expect(second).not.toHaveBeenCalled();
    release();
    expect(await a).toEqual({ ok: true });
    expect(await startOf(q.id)).toBe(addDays(TODAY, 10));
  });

  it("a double submit of the same date: one billing call and one change logged; a repeat afterwards is a no-op success", async () => {
    const { q, lead } = await started();
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      await new Promise((r) => setTimeout(r, 50));
      return echo(init);
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const by = await staff();
    const day = addDays(TODAY, 12);
    const both = await Promise.all([changeStartDate(q.id, day, by, new Date(), f), changeStartDate(q.id, day, by, new Date(), f)]);
    expect(both).toContainEqual({ ok: true });
    for (const r of both) expect([{ ok: true }, { ok: false, error: "try_later" }]).toContainEqual(r);
    expect(await changeStartDate(q.id, day, by, new Date(), f)).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(1);
    expect(await startOf(q.id)).toBe(day);
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id} and detail like 'Start date%'`;
    expect(ev).toHaveLength(1);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });

  it("change_after_handover_calls_freddy_and_saves", async () => {
    const { q } = await started();
    const f = fakeFetch(echo);
    expect(await changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), f)).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://billing.example.test/api/v1/onboarding/start-date");
    expect(init.method).toBe("POST");
    const h = new Headers(init.headers);
    expect(h.get("x-labb-onboarding-secret")).toBe("o".repeat(40));
    expect(h.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ quote_id: Number(q.id), start_date: addDays(TODAY, 10) });
    expect(await startOf(q.id)).toBe(addDays(TODAY, 10));
    expect((await sql()<SalesQuote[]>`select * from sales_quotes where id = ${q.id}`)[0].handover_body).toBe("{}");
  });

  it("idempotency_key_has_quote_and_date", async () => {
    const { q } = await started();
    const f = fakeFetch(echo);
    await changeStartDate(q.id, addDays(TODAY, 11), await staff(), new Date(), f);
    const init = (f.mock.calls[0] as [string, RequestInit])[1];
    expect(new Headers(init.headers).get("x-idempotency-key")).toBe(`quote-${q.id}-start-${addDays(TODAY, 11)}`);
  });

  it("freddy_409_shows_contact_labb", async () => {
    const { q } = await started();
    const f = fakeFetch(() => json(409, { error: "already_started" }));
    expect(await changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), f)).toEqual({ ok: false, error: "already_started" });
    expect(await startOf(q.id)).toBe(addDays(TODAY, 5));
    vi.stubGlobal("fetch", f);
    try {
      expect(await post({ token: q.token, action: "start-date", start_date: addDays(TODAY, 12) })).toBe(`/quote/${q.token}?scheduled=1&e=locked#start`);
    } finally {
      vi.unstubAllGlobals();
    }
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ scheduled: "1", e: "locked" }) }));
    expect(html).toContain("This can&#x27;t be changed online any more. Contact Labb.");
    expect(html).not.toMatch(/freddy/i);
  });

  it("freddy_404_before_handover_lands_try_later", async () => {
    // The body is stored (a send is under way) but the billing system has no handover for it yet.
    const { q } = await scheduled({ handover_body: "{}", handover_claimed_at: new Date() });
    for (const answer of [() => json(404, { error: "not_found" }), () => json(503, {}), () => { throw new TypeError("fetch failed"); }]) {
      const f = fakeFetch(answer);
      expect(await changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), f)).toEqual({ ok: false, error: "try_later" });
      expect(f).toHaveBeenCalledTimes(1);
    }
    expect(await startOf(q.id)).toBe(addDays(TODAY, 5));
    vi.stubGlobal("fetch", fakeFetch(() => json(404, { error: "not_found" })));
    try {
      expect(await post({ token: q.token, action: "start-date", start_date: addDays(TODAY, 12) })).toBe(`/quote/${q.token}?scheduled=1&e=later#start`);
    } finally {
      vi.unstubAllGlobals();
    }
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ scheduled: "1", e: "later" }) }));
    expect(html).toContain("try again in a few minutes");
  });

  it("not yet sent: the local change applies and the billing system isn't called", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(echo);
    expect(await changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), f)).toEqual({ ok: true });
    expect(f).not.toHaveBeenCalled();
    expect(await startOf(q.id)).toBe(addDays(TODAY, 10));
  });

  it("lead_event_logged", async () => {
    const { q, lead } = await started();
    await changeStartDate(q.id, addDays(TODAY, 10), "client", new Date(), fakeFetch(echo));
    const ev = await sql()<{ event: string; detail: string }[]>`select event, detail from lead_events where lead_id = ${lead.id}`;
    expect(ev).toContainEqual({ event: "quote", detail: expect.stringContaining(`changed from ${addDays(TODAY, 5)} to ${addDays(TODAY, 10)} by the client`) });
  });

  it("the client can't move it on or after the start day; a bad date never calls out", async () => {
    const a = await started({ start_date: d(TODAY) });
    const f = fakeFetch(echo);
    expect(await changeStartDate(a.q.id, addDays(TODAY, 3), "client", new Date(), f)).toEqual({ ok: false, error: "not_scheduled" });
    const b = await started();
    expect(await changeStartDate(b.q.id, addDays(TODAY, -1), "client", new Date(), f)).toEqual({ ok: false, error: "invalid_date" });
    expect(f).not.toHaveBeenCalled();
  });

  it("a started quote's page offers the change form before the start day", async () => {
    const { q } = await started();
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ start: "1" }) }));
    expect(html).toContain('value="start-date"');
    expect(html).not.toMatch(/freddy/i);
  });
});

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

  it("a claimed send that hasn't reached the billing system yet: try later, nothing changes", async () => {
    const f = fakeFetch(() => json(404, { error: "not_found" }));
    const b = await scheduled({ handover_claimed_at: new Date() });
    expect(await changeStartDate(b.q.id, addDays(TODAY, 9), await staff(), new Date(), f)).toEqual({ ok: false, error: "try_later" });
    expect(await startOf(b.q.id)).toBe(addDays(TODAY, 5));
  });

  it("refuses a quote that isn't scheduled", async () => {
    const { q } = await scheduled({ status: "handover_failed", handover_body: "{}" });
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
    // Still scheduled (handover not yet confirmed): the setting-up wording (review N1).
    expect(subject).toContain("setting up your Labb account");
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
    const { q } = await scheduled({ start_date: d(TODAY) });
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
    expect(await render({ start_date: d(TODAY) }, { scheduled: "1", e: "locked" })).toContain("can&#x27;t be changed online any more");
  });
  it("no form on the start day (scheduled or started) or after a failed setup", async () => {
    for (const over of [{ start_date: d(TODAY) }, { status: "started", handover_body: "{}", start_date: d(TODAY) }, { status: "handover_failed", handover_body: "{}" }] as Partial<SalesQuote>[]) {
      expect(await render(over, { start: "1" })).not.toContain('value="start-date"');
    }
    expect(await render({ start_date: d(TODAY) }, { start: "1" })).toContain("can&#x27;t be changed online any more");
  });
});
