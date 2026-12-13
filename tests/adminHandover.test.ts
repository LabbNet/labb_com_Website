import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Staff side of lead to client: Retry and start-date actions on the admin quote route, the handover
// panel on the admin quote page, and the onboarding PDF's payment rows (never "unpaid" for this flow).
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
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
}));
// AdminBar is an async server component, which react-dom/server can't render; the panel is what's tested.
vi.mock("@/components/AdminBar", () => ({ AdminBar: () => null, Flash: () => null }));
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import { COOKIE, sign } from "@/lib/session";
import { addDays, todayEt } from "@/lib/leadToClient";
import { paymentRows } from "@/lib/onboardingPdf";
import { totals, type SalesQuote } from "@/lib/salesQuotes";
import { POST } from "@/app/api/admin/sales-quotes/route";
import QuoteEditor from "@/app/admin/sales-quotes/[id]/page";
import { makeAdmin, makeMember, makeQuote, resetDb } from "./helpers";

const SITE = "https://labb.test";
const ENV_KEYS = ["STRIPE_SECRET_KEY"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(async () => {
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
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

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}
async function post(body: Record<string, string>) {
  const res = await POST(new Request(`${SITE}/api/admin/sales-quotes`, {
    method: "POST",
    headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  }));
  expect(res.status).toBe(303);
  return new URL(res.headers.get("location")!).pathname;
}
const flash = () => JSON.parse(scope.cookies.get("labb_flash") ?? "null") as { msg: string; kind: string } | null;
const row = async (id: string) => (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`)[0];

const TODAY = todayEt();
const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const BILLING = { email: "billing@example.test", phone: "5015550100", bill: { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" }, ship: null };
const lc = (over: Partial<SalesQuote> = {}) =>
  makeQuote({
    status: "scheduled", flow: "lead-to-client", start_date: d(addDays(TODAY, 5)), signed_at: new Date(), signed_name: "Pat Tester",
    billing: BILLING, stripe_customer: "cus_test1", stripe_payment_method: "pm_test1234abcd", ...over,
  });

describe("admin route: retry-handover", () => {
  it("queues a retry for a failed handover", async () => {
    await signIn(await makeAdmin());
    const { q, lead } = await lc({ status: "handover_failed", handover_attempts: 7, handover_next_at: null, handover_body: "{}",
      handover_error: { step: "create_client", error: "email_taken", message: "m", retryable: false } });
    await post({ action: "retry-handover", quote: String(q.id) });
    expect(flash()).toMatchObject({ kind: "ok" });
    expect(flash()?.msg).toContain("Retry queued");
    const [r] = await sql()<{ due: boolean; handover_attempts: number }[]>`select handover_next_at <= now() as due, handover_attempts from sales_quotes where id = ${q.id}`;
    expect(r).toEqual({ due: true, handover_attempts: 0 });
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail).join("\n")).toMatch(/retry/i);
  });
  it("is an error on a scheduled quote", async () => {
    await signIn(await makeAdmin());
    const { q } = await lc();
    await post({ action: "retry-handover", quote: String(q.id) });
    expect(flash()?.kind).toBe("error");
    expect((await row(q.id)).handover_next_at).toBeNull();
  });
});

describe("admin route: start-date", () => {
  it("works on a locked (scheduled) quote and emails the lead the new date", async () => {
    await signIn(await makeAdmin());
    const { q } = await lc();
    await post({ action: "start-date", quote: String(q.id), start_date: addDays(TODAY, 20) });
    expect(flash()?.kind).toBe("ok");
    expect((await row(q.id)).start_date!.toISOString().slice(0, 10)).toBe(addDays(TODAY, 20));
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });
  it("is an error when the billing system can't take the change yet", async () => {
    await signIn(await makeAdmin());
    const { q } = await lc({ handover_body: "{}" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not_found" }), { status: 404 })));
    try {
      await post({ action: "start-date", quote: String(q.id), start_date: addDays(TODAY, 20) });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(flash()?.kind).toBe("error");
    expect((await row(q.id)).start_date!.toISOString().slice(0, 10)).toBe(addDays(TODAY, 5));
  });
  it("other edits on a locked quote are still refused", async () => {
    await signIn(await makeAdmin());
    const { q } = await lc({ title: "Original" });
    await post({ action: "save", quote: String(q.id), title: "Changed" });
    expect((await row(q.id)).title).toBe("Original");
  });
});

describe("admin route: access", () => {
  it("redirects non-admins to /admin-login and changes nothing", async () => {
    const { q } = await lc({ status: "handover_failed", handover_body: "{}" });
    expect(await post({ action: "retry-handover", quote: String(q.id) })).toBe("/admin-login");
    await signIn(await makeMember());
    expect(await post({ action: "start-date", quote: String(q.id), start_date: addDays(TODAY, 20) })).toBe("/admin-login");
    expect((await row(q.id)).handover_next_at).toBeNull();
  });
});

async function page(over: Partial<SalesQuote>) {
  await signIn(await makeAdmin());
  const { q } = await lc(over);
  return renderToStaticMarkup(await QuoteEditor({ params: Promise.resolve({ id: String(q.id) }) }));
}

describe("admin quote page: handover panel", () => {
  it("signed, card not saved yet", async () => {
    const html = await page({ status: "signed", stripe_payment_method: null });
    expect(html).toContain("Signed, card not saved yet");
    expect(html).not.toContain("waiting for payment");
  });
  it("scheduled: start date form, Stripe customer link and the card's last 8", async () => {
    const html = await page({});
    expect(html).toContain("<h2>Scheduled</h2>");
    expect(html).toContain('value="start-date"');
    expect(html).toContain(`value="${addDays(TODAY, 5)}"`);
    expect(html).toContain("https://dashboard.stripe.com/test/customers/cus_test1");
    expect(html).toContain("…1234abcd");
    expect(html).not.toContain("pm_test1234abcd");
    expect(html).not.toContain("waiting for payment");
  });
  it("setup failed: attempts, the error, next retry and the Retry button", async () => {
    const next = new Date(Date.now() + 60 * 60_000);
    const html = await page({ status: "handover_failed", handover_body: "{}", handover_attempts: 2, handover_next_at: next,
      handover_error: { step: "qb_customer", error: "quickbooks", message: "QuickBooks down", retryable: true } });
    expect(html).toContain("<h2>Setup failed</h2>");
    expect(html).toContain("qb_customer · quickbooks · QuickBooks down");
    expect(html).toContain("Retryable: yes");
    expect(html).toContain("Attempts: 2");
    expect(html).toContain('value="retry-handover"');
    expect(html).not.toContain('value="start-date"');
  });
  it("started: the LWD client, order and subscription ids", async () => {
    const html = await page({ status: "started", handover_body: "{}", started_at: new Date(), handover_result: { client_id: 1234, order_id: 21950, subscription_id: 7 } });
    expect(html).toContain("<h2>Started</h2>");
    // LC-32: staff can still move a started quote's start date; the billing system confirms it.
    expect(html).toContain('value="start-date"');
    expect(html).toContain("1234");
    expect(html).toContain("21950");
    expect(html).toContain("Subscription ID: 7");
    expect(html).not.toContain('value="retry-handover"');
  });
  it("live keys link to the live Stripe dashboard", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_live_fake";
    const html = await page({});
    expect(html).toContain("https://dashboard.stripe.com/customers/cus_test1");
  });
  it("a checkout-flow signed quote keeps today's heading and has no handover panel", async () => {
    const html = await page({ status: "signed", flow: "checkout" });
    expect(html).toContain("Signed, waiting for payment");
    expect(html).not.toContain('value="retry-handover"');
    expect(html).not.toContain("dashboard.stripe.com/test/customers");
  });
});

describe("onboarding PDF payment rows", () => {
  const t = totals([{ unit_cents: 49900, qty: 1, billing: "once" }], "monthly");
  it("never calls a lead-to-client quote unpaid or due at acceptance", async () => {
    for (const status of ["signed", "scheduled", "started", "handover_failed"]) {
      const { q } = await lc({ status });
      const text = paymentRows(q, t).flat().join(" | ");
      expect(text).not.toMatch(/awaiting|due at acceptance|unpaid/i);
      expect(text).toMatch(/nothing (is |was )?charged/i);
      expect(text).not.toMatch(/freddy/i);
    }
  });
  it("names the start date as stored (not the day before in ET)", async () => {
    const { q } = await lc({ status: "scheduled", start_date: d("2027-01-04") });
    expect(paymentRows(q, t)).toContainEqual(["Payment status", "Card saved for autopay. Account setup and billing start January 4, 2027."]);
  });
  it("checkout quotes keep today's rows", async () => {
    const { q } = await lc({ status: "signed", flow: "checkout" });
    const rows = paymentRows(q, t);
    expect(rows).toContainEqual(["Due at acceptance", "$499.00"]);
    expect(rows).toContainEqual(["Payment status", "Awaiting card payment"]);
  });
});
