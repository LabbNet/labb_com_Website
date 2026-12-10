import { beforeEach, describe, expect, it, vi } from "vitest";

// Lead-to-client quotes are never charged or chased by labb.com: no Checkout, no Pay now link, no pay
// reminder and no markPaid (review C1 from LC-2). Checkout quotes, including legacy flow-null ones,
// keep today's behavior. Stripe and mail are faked.
const scope = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({ get: () => undefined, has: () => false, set: () => {}, delete: () => {} }),
}));
const fake = vi.hoisted(() => ({
  checkout: { sessions: { create: vi.fn() } },
  paymentIntents: { create: vi.fn() },
  subscriptions: { create: vi.fn() },
}));
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripe: () => fake, stripeEnabled: true }));
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { sql } from "@/lib/db";
import { isCheckoutFlow, markPaid, quoteCheckout, runQuotePayJobs, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";
import { GET as payGet } from "@/app/api/quote/pay/route";
import { POST } from "@/app/api/quote/route";
import { makeQuote, resetDb } from "./helpers";

const SITE = "https://labb.test";
const BILLING = { email: "billing@example.test", phone: "(501) 555-0100", bill: { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" } };
const ITEMS: Partial<QuoteItem>[] = [
  { name: "Reader", category: "readers", unit: "each", unit_cents: 49900, qty: 1, billing: "once" },
  { name: "Labb software", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly" },
];

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
  fake.checkout.sessions.create.mockResolvedValue({ id: "cs_test_pay", url: "https://checkout.stripe.test/pay" });
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "user-agent": "TestBrowser/1.0" });
});

const anHourAgo = () => new Date(Date.now() - 60 * 60_000);
const signed = (over: Partial<SalesQuote> = {}) =>
  makeQuote({ status: "signed", payment_mode: "labb-card", billing: BILLING, signed_at: anHourAgo(), signed_name: "Pat Tester", ...over }, ITEMS);
const row = async (id: string) => (await sql()<(SalesQuote & { pay_reminders: number })[]>`select * from sales_quotes where id = ${id}`)[0];
const where = (res: Response) => {
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.origin === SITE ? loc.pathname + loc.search + loc.hash : loc.href;
};

describe("isCheckoutFlow", () => {
  it("is false only for lead-to-client", () => {
    expect(isCheckoutFlow({ flow: "lead-to-client" })).toBe(false);
    expect(isCheckoutFlow({ flow: "checkout" })).toBe(true);
    expect(isCheckoutFlow({ flow: null })).toBe(true);
  });
});

describe("runQuotePayJobs", () => {
  it("sends no pay reminder for a lead-to-client quote; a legacy quote still gets one", async () => {
    const lc = await signed({ flow: "lead-to-client" });
    const legacy = await signed({ flow: null });
    await runQuotePayJobs();
    expect((await row(lc.q.id)).pay_reminders).toBe(0);
    expect((await row(legacy.q.id)).pay_reminders).toBe(1);
    const to = mail.sendMail.mock.calls.map((c) => c[0]);
    expect(mail.sendMail.mock.calls.filter((c) => /Complete your Labb order/.test(String(c[1])))).toHaveLength(1);
    expect(to).toContain("billing@example.test");
    expect(mail.sendMail.mock.calls.some((c) => String(c[3]).includes(lc.q.token))).toBe(false);
  });
});

describe("markPaid", () => {
  it("leaves a lead-to-client quote's status alone", async () => {
    for (const status of ["signed", "scheduled"] as const) {
      const { q } = await signed({ flow: "lead-to-client", status });
      await markPaid(q.id, 0, null);
      const r = await row(q.id);
      expect(r.status).toBe(status);
      expect(r.paid_at).toBeNull();
    }
  });
  it("still marks a checkout quote paid", async () => {
    const { q } = await signed({ flow: "checkout" });
    await markPaid(q.id, 0, null);
    expect((await row(q.id)).status).toBe("paid");
  });
});

describe("quoteCheckout", () => {
  it("refuses a lead-to-client quote without calling Stripe", async () => {
    const { q, items, lead } = await signed({ flow: "lead-to-client" });
    await expect(quoteCheckout(q, items, lead)).rejects.toThrow("Not a checkout quote");
    expect(fake.checkout.sessions.create).not.toHaveBeenCalled();
    expect(fake.paymentIntents.create).not.toHaveBeenCalled();
    expect(fake.subscriptions.create).not.toHaveBeenCalled();
  });
});

describe("pay routes", () => {
  it("GET /api/quote/pay sends a lead-to-client quote back to the quote page", async () => {
    const { q } = await signed({ flow: "lead-to-client" });
    expect(where(await payGet(new Request(`${SITE}/api/quote/pay?t=${q.token}`)))).toBe(`/quote/${q.token}?open=1`);
    expect(fake.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("POST action=pay sends a lead-to-client quote back to the quote page", async () => {
    const { q } = await signed({ flow: "lead-to-client" });
    const res = await POST(new Request(`${SITE}/api/quote`, {
      method: "POST",
      headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: q.token, action: "pay" }).toString(),
    }));
    expect(where(res)).toBe(`/quote/${q.token}?open=1`);
    expect(fake.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("a checkout quote still opens Checkout from the pay link", async () => {
    const { q } = await signed({ flow: "checkout" });
    expect(where(await payGet(new Request(`${SITE}/api/quote/pay?t=${q.token}`)))).toBe("https://checkout.stripe.test/pay");
  });
});
