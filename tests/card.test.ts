import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Card saved with Stripe Checkout setup mode: never a payment, never a subscription. Stripe is faked.
const fake = vi.hoisted(() => ({
  customers: { create: vi.fn() },
  checkout: { sessions: { create: vi.fn(), retrieve: vi.fn() } },
  paymentIntents: { create: vi.fn() },
  subscriptions: { create: vi.fn() },
  webhooks: { constructEvent: vi.fn() },
}));
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripe: () => fake, stripeEnabled: true }));

import { sql } from "@/lib/db";
import { AUTOPAY_CONSENT_TEXT, todayEt, ymd } from "@/lib/leadToClient";
import { cardHooks, finishCardSetup, startCardSetup } from "@/lib/leadToClientCard";
import type { SalesQuote } from "@/lib/salesQuotes";
import { GET as cardGet } from "@/app/api/quote/card/route";
import { POST as webhookPost } from "@/app/api/stripe/webhook/route";
import { makeQuote, resetDb } from "./helpers";

const BILLING = {
  email: "billing@example.test",
  phone: "(501) 555-0100",
  bill: { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" },
};

let onScheduled: ReturnType<typeof vi.spyOn>;
let savedHook: string | undefined;
beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
  fake.customers.create.mockResolvedValue({ id: "cus_x" });
  fake.checkout.sessions.create.mockResolvedValue({ id: "cs_test_abc", url: "https://checkout.stripe.test/s" });
  onScheduled = vi.spyOn(cardHooks, "onScheduled").mockResolvedValue(undefined);
  savedHook = process.env.STRIPE_WEBHOOK_SECRET;
});
afterEach(() => {
  onScheduled.mockRestore();
  if (savedHook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = savedHook;
});

const signedLc = (over: Partial<SalesQuote> = {}) =>
  makeQuote({ status: "signed", flow: "lead-to-client", billing: BILLING, signed_at: new Date(), ...over });

const statusOf = async (id: string) =>
  (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`)[0];

function session(q: SalesQuote, over: Record<string, unknown> = {}, si: Record<string, unknown> = {}) {
  return {
    id: "cs_test_abc",
    object: "checkout.session",
    status: "complete",
    mode: "setup",
    payment_status: "no_payment_required",
    customer: "cus_x",
    metadata: { kind: "lead-to-client", quoteId: String(q.id), leadId: String(q.lead_id) },
    setup_intent: { id: "seti_1", status: "succeeded", customer: "cus_x", payment_method: "pm_1", ...si },
    ...over,
  };
}

describe("startCardSetup", () => {
  it("creates the Stripe customer once with lead-to-client metadata and stores it", async () => {
    const { q, lead } = await signedLc();
    const url = await startCardSetup(q, lead);
    expect(url).toBe("https://checkout.stripe.test/s");
    expect(fake.customers.create).toHaveBeenCalledTimes(1);
    const [params, opts] = fake.customers.create.mock.calls[0];
    expect(params).toMatchObject({
      email: "billing@example.test",
      name: "Example Clinic",
      phone: "(501) 555-0100",
      metadata: { kind: "lead-to-client", quoteId: String(q.id), leadId: String(lead.id) },
    });
    // Keyed on the random token, so two databases sharing one Stripe account never collide on quote ids.
    expect(opts).toEqual({ idempotencyKey: `lc-customer-${q.token}` });
    expect((await statusOf(q.id)).stripe_customer).toBe("cus_x");
  });

  it("opens a setup-mode session: card only, no line items, consent shown, never a charge", async () => {
    const { q, lead } = await signedLc();
    await startCardSetup(q, lead);
    expect(fake.checkout.sessions.create).toHaveBeenCalledTimes(1);
    const [p] = fake.checkout.sessions.create.mock.calls[0];
    const meta = { kind: "lead-to-client", quoteId: String(q.id), leadId: String(lead.id) };
    expect(p.mode).toBe("setup");
    expect(p.customer).toBe("cus_x");
    expect(p.allowed_payment_method_types).toEqual(["card"]);
    expect(p.payment_method_types).toBeUndefined();
    expect(p.metadata).toEqual(meta);
    expect(p.setup_intent_data).toEqual({ metadata: meta });
    expect(p.line_items).toBeUndefined();
    expect(p.subscription_data).toBeUndefined();
    expect(p.success_url.endsWith(`/api/quote/card?t=${q.token}&s={CHECKOUT_SESSION_ID}`)).toBe(true);
    expect(p.custom_text.submit.message).toBe(AUTOPAY_CONSENT_TEXT);
    expect(fake.paymentIntents.create).not.toHaveBeenCalled();
    expect(fake.subscriptions.create).not.toHaveBeenCalled();
  });

  it("reuses a stored customer", async () => {
    const { q, lead } = await signedLc({ stripe_customer: "cus_x" });
    await startCardSetup(q, lead);
    expect(fake.customers.create).not.toHaveBeenCalled();
    expect(fake.checkout.sessions.create.mock.calls[0][0].customer).toBe("cus_x");
  });
});

describe("finishCardSetup", () => {
  it("schedules once, then reports already", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x" });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q));
    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("scheduled");
    expect(fake.checkout.sessions.retrieve).toHaveBeenCalledWith("cs_test_abc", { expand: ["setup_intent"] });
    const row = await statusOf(q.id);
    expect(row.status).toBe("scheduled");
    expect(row.stripe_payment_method).toBe("pm_1");
    expect(row.card_session).toBe("cs_test_abc");
    expect(onScheduled).toHaveBeenCalledTimes(1);
    expect(onScheduled).toHaveBeenCalledWith(q.id);

    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("already");
    expect(onScheduled).toHaveBeenCalledTimes(1);
  });

  it("a start date that passed before the card was saved moves to today ET (review R3)", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x", start_date: new Date("2026-01-05T00:00:00Z") });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q));
    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("scheduled");
    const row = await statusOf(q.id);
    expect(row.status).toBe("scheduled");
    expect(ymd(new Date(row.start_date!))).toBe(todayEt());
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${q.lead_id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringContaining(`start date moved from 2026-01-05 to ${todayEt()}`));
  });

  it("a start date still ahead is left alone", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x", start_date: new Date("2099-01-05T00:00:00Z") });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q));
    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("scheduled");
    expect(ymd(new Date((await statusOf(q.id)).start_date!))).toBe("2099-01-05");
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${q.lead_id}`;
    expect(ev.map((e) => e.detail).join("\n")).not.toContain("start date moved");
  });

  const bad: [string, (q: SalesQuote) => unknown][] = [
    ["a different customer", (q) => session(q, { customer: "cus_other" }, { customer: "cus_other" })],
    ["a setup intent on a different customer", (q) => session(q, {}, { customer: "cus_other" })],
    ["a setup intent that needs action", (q) => session(q, {}, { status: "requires_action" })],
    ["a metadata quoteId mismatch", (q) => session(q, { metadata: { kind: "lead-to-client", quoteId: "999999", leadId: String(q.lead_id) } })],
    ["an open session", (q) => session(q, { status: "open" })],
    ["a payment-mode session", (q) => session(q, { mode: "payment" })],
  ];
  it.each(bad)("rejects %s", async (_name, make) => {
    const { q } = await signedLc({ stripe_customer: "cus_x" });
    fake.checkout.sessions.retrieve.mockResolvedValue(make(q));
    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("rejected");
    expect((await statusOf(q.id)).status).toBe("signed");
    expect(onScheduled).not.toHaveBeenCalled();
  });

  it("rejects a checkout-flow quote", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x", flow: "checkout" });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q));
    expect(await finishCardSetup(q.id, "cs_test_abc")).toBe("rejected");
    expect((await statusOf(q.id)).status).toBe("signed");
  });
});

describe("GET /api/quote/card", () => {
  const get = (t: string, s: string) =>
    cardGet(new Request(`https://labb.test/api/quote/card?t=${encodeURIComponent(t)}&s=${encodeURIComponent(s)}`));

  it("sends a scheduled (or already scheduled) quote to ?scheduled=1", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x" });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q));
    for (let n = 0; n < 2; n++) {
      const r = await get(q.token, "cs_test_abc");
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe(`https://labb.test/quote/${q.token}?scheduled=1`);
    }
    expect(onScheduled).toHaveBeenCalledTimes(1);
  });

  it("sends a rejected or malformed session back to the card step", async () => {
    const { q } = await signedLc({ stripe_customer: "cus_x" });
    fake.checkout.sessions.retrieve.mockResolvedValue(session(q, { customer: "cus_other" }));
    for (const s of ["cs_test_abc", "cs_bogus_abc", "pi_test_abc", "cs_test_a-b"]) {
      const r = await get(q.token, s);
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe(`https://labb.test/quote/${q.token}?signed=1&e=card`);
    }
    expect(fake.checkout.sessions.retrieve).toHaveBeenCalledTimes(1);
    expect((await statusOf(q.id)).status).toBe("signed");
  });
});

describe("Stripe webhook", () => {
  it("finishes the card setup on checkout.session.completed", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_fake";
    const { q } = await signedLc({ stripe_customer: "cus_x" });
    const s = session(q);
    fake.webhooks.constructEvent.mockReturnValue({ type: "checkout.session.completed", data: { object: { ...s, setup_intent: "seti_1" } } });
    fake.checkout.sessions.retrieve.mockResolvedValue(s);
    const r = await webhookPost(new Request("https://labb.test/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=x" }, body: "{}" }));
    expect(r.status).toBe(200);
    expect((await statusOf(q.id)).status).toBe("scheduled");
    expect(onScheduled).toHaveBeenCalledTimes(1);
  });
});
