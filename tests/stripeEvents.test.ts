import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// labb.com shares its Stripe account with the billing system. The webhook acts only on events labb.com
// created (its metadata kinds, plus legacy certification sessions); everything else is acknowledged and
// ignored. Stripe is faked.
const fake = vi.hoisted(() => ({
  webhooks: { constructEvent: vi.fn() },
  enrollInLms: vi.fn(),
  markPaid: vi.fn(),
}));
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripe: () => fake, stripeEnabled: true, enrollInLms: fake.enrollInLms }));
vi.mock("@/lib/salesQuotes", async (orig) => ({ ...(await orig<object>()), markPaid: fake.markPaid }));

import { sql } from "@/lib/db";
import { LABB_KINDS, labbOwnsEvent } from "@/lib/stripeEvents";
import type { SalesQuote } from "@/lib/salesQuotes";
import { POST } from "@/app/api/stripe/webhook/route";
import { makeQuote, resetDb } from "./helpers";

const session = (metadata: Record<string, string> | null, type = "checkout.session.completed") =>
  ({ type, data: { object: { id: "cs_test_1", object: "checkout.session", payment_status: "paid", metadata } } });
const invoice = (inv: Record<string, unknown>, type = "invoice.paid") => ({ type, data: { object: { object: "invoice", ...inv } } });

describe("labbOwnsEvent", () => {
  it("lists labb.com's kinds", () => {
    expect([...LABB_KINDS]).toEqual(["sales-quote", "lead-to-client", "course", "quick-test", "certification", "cpp-billing"]);
  });

  it.each(["sales-quote", "lead-to-client", "course", "quick-test", "certification", "cpp-billing"])("owns a session of kind %s", (kind) => {
    expect(labbOwnsEvent(session({ kind }))).toBe(true);
    expect(labbOwnsEvent(session({ kind }, "checkout.session.async_payment_succeeded"))).toBe(true);
  });

  it("owns a legacy certification session with sku and lmsCourse but no kind", () => {
    expect(labbOwnsEvent(session({ sku: "cert-dot", lmsCourse: "dot-101" }))).toBe(true);
    expect(labbOwnsEvent(session({ sku: "cert-dot", lmsCourse: "" }))).toBe(true);
  });

  it("owns an invoice for a sales-quote subscription", () => {
    expect(labbOwnsEvent(invoice({ parent: { subscription_details: { subscription: "sub_1", metadata: { kind: "sales-quote" } } } }))).toBe(true);
  });

  it("owns an invoice with a subscription and no metadata (the subscription lookup decides)", () => {
    expect(labbOwnsEvent(invoice({ parent: { subscription_details: { subscription: "sub_1", metadata: null } } }))).toBe(true);
    expect(labbOwnsEvent(invoice({ subscription: "sub_1" }, "invoice.payment_failed"))).toBe(true);
  });

  it("owns a subscription event of kind sales-quote or without a kind", () => {
    expect(labbOwnsEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_1", metadata: { kind: "sales-quote" } } } })).toBe(true);
    expect(labbOwnsEvent({ type: "customer.subscription.deleted", data: { object: { id: "sub_1", metadata: {} } } })).toBe(true);
  });

  it("owns CPP billing subscription events (rebase onto CPP billing, 2026-12-12)", () => {
    const sub = (metadata: Record<string, string>, type: string) => ({ type, data: { object: { id: "sub_1", object: "subscription", status: "active", metadata } } });
    expect(labbOwnsEvent(sub({ kind: "cpp-billing", accountId: "a1" }, "customer.subscription.updated"))).toBe(true);
    expect(labbOwnsEvent(sub({ kind: "cpp-billing", accountId: "a1" }, "customer.subscription.deleted"))).toBe(true);
    expect(labbOwnsEvent(sub({ kind: "freddy-subscription" }, "customer.subscription.updated"))).toBe(false);
  });

  it("ignores the billing system's card-update session", () => {
    expect(labbOwnsEvent(session({ kind: "freddy-card-update", client_id: "5" }))).toBe(false);
    // A foreign kind wins over legacy-looking keys.
    expect(labbOwnsEvent(session({ kind: "freddy-card-update", sku: "x", lmsCourse: "y" }))).toBe(false);
  });

  it("ignores a session with no metadata, as from a payment link", () => {
    expect(labbOwnsEvent(session(null))).toBe(false);
    expect(labbOwnsEvent(session({}))).toBe(false);
  });

  it("ignores setup_intent.succeeded and other types", () => {
    expect(labbOwnsEvent({ type: "setup_intent.succeeded", data: { object: { metadata: { kind: "lead-to-client" } } } })).toBe(false);
    expect(labbOwnsEvent({ type: "payment_intent.succeeded", data: { object: { metadata: {} } } })).toBe(false);
  });

  it("ignores an invoice with no subscription, or another system's subscription", () => {
    expect(labbOwnsEvent(invoice({}))).toBe(false);
    expect(labbOwnsEvent(invoice({ parent: { subscription_details: { subscription: "sub_1", metadata: { kind: "freddy-subscription" } } } }))).toBe(false);
    expect(labbOwnsEvent({ type: "customer.subscription.updated", data: { object: { id: "sub_1", metadata: { kind: "freddy-subscription" } } } })).toBe(false);
  });
});

describe("webhook POST", () => {
  let savedHook: string | undefined;
  beforeEach(async () => {
    await resetDb();
    vi.clearAllMocks();
    savedHook = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_fake";
  });
  afterEach(() => {
    if (savedHook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = savedHook;
  });
  const post = () =>
    POST(new Request("https://labb.test/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=x" }, body: "{}" }));

  it("acknowledges and ignores a freddy-card-update session without touching any quote", async () => {
    const { q } = await makeQuote({ status: "signed", flow: "checkout" });
    const before = (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${q.id}`)[0];
    fake.webhooks.constructEvent.mockReturnValue({
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_f", payment_status: "paid", customer_details: { email: "a@example.test" }, metadata: { kind: "freddy-card-update", client_id: "5", quoteId: String(q.id), lmsCourse: "dot-101" } } },
    });
    const r = await post();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ received: true, ignored: true });
    expect(fake.markPaid).not.toHaveBeenCalled();
    expect(fake.enrollInLms).not.toHaveBeenCalled();
    const after = (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${q.id}`)[0];
    expect(after).toEqual(before);
  });

  it("still handles a sales-quote session", async () => {
    const { q } = await makeQuote({ status: "signed", flow: "checkout" });
    fake.webhooks.constructEvent.mockReturnValue({
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_q", payment_status: "paid", amount_total: 1000, metadata: { kind: "sales-quote", quoteId: String(q.id) } } },
    });
    const r = await post();
    expect(await r.json()).toEqual({ received: true });
    expect(fake.markPaid).toHaveBeenCalledWith(String(q.id), 1000, "cs_test_q");
  });
});
