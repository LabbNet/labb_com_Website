import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The public quote page for lead-to-client quotes: card button, banners, start date and consent.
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
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripeEnabled: true }));

import { renderToStaticMarkup } from "react-dom/server";
import { AUTOPAY_CONSENT_TEXT, NEW_FLOW_BILLING_NOTE } from "@/lib/leadToClient";
import type { SalesQuote } from "@/lib/salesQuotes";
import QuotePage from "@/app/quote/[token]/page";
import { makeQuote, resetDb } from "./helpers";

const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(async () => {
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://freddy.example.test";
  process.env.FREDDY_ONBOARDING_SECRET = "o".repeat(40);
  scope.headers = new Headers({ host: "labb.test" });
  scope.cookies = new Map();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const future = new Date(Date.now() + 30 * 86400000);
async function render(over: Partial<SalesQuote>, sp: Record<string, string> = {}) {
  const { q } = await makeQuote({ expires_on: future, signed_name: "Pat Tester", ...over });
  const el = await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve(sp) });
  const html = renderToStaticMarkup(el);
  expect(html).not.toMatch(/freddy/i);
  return html;
}

describe("quote page, lead to client", () => {
  it("a signed lead-to-client quote shows the card button", async () => {
    const html = await render({ status: "signed", flow: "lead-to-client", signed_at: new Date() });
    expect(html).toContain("Save your card");
    expect(html).toContain('value="card"');
    expect(html).not.toContain("Pay now");
  });

  it("the card-saved banner follows the quote's status, not ?scheduled=1", async () => {
    const signed = await render({ status: "signed", flow: "lead-to-client", signed_at: new Date() }, { scheduled: "1" });
    expect(signed).toContain("Save your card");
    expect(signed).not.toContain("Your card is saved");
    const started = await render({ status: "started", flow: "lead-to-client" }, { scheduled: "1" });
    expect(started).toContain("Your Labb account is set up.");
    expect(started).not.toContain("Your card is saved");
  });

  it("shows the card error after a failed card step", async () => {
    const html = await render({ status: "signed", flow: "lead-to-client", signed_at: new Date() }, { signed: "1", e: "card" });
    expect(html).toContain("The card wasn&#x27;t saved. Try again.");
  });

  it("a signed checkout-flow quote keeps Pay now and no card button", async () => {
    const html = await render({ status: "signed", flow: null, signed_at: new Date() });
    expect(html).not.toContain('value="card"');
    expect(html).toContain("Pay now");
  });

  it("scheduled, started and setup-failed banners", async () => {
    expect(await render({ status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z") }))
      .toContain("Your card is saved and nothing was charged.</strong> We&#x27;re setting up your account now. It&#x27;ll be ready in a few minutes. Billing starts on January 4, 2027. Your first shipment goes out on January 4, 2027.");
    expect(await render({ status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z") })).not.toContain("ready now");
    expect(await render({ status: "started", flow: "lead-to-client", start_date: new Date(Date.now() + 10 * 86400000) })).toContain("Your account is ready now.");
    expect(await render({ status: "started", flow: "lead-to-client" })).toContain("Your Labb account is set up.");
    const failed = await render({ status: "handover_failed", flow: "lead-to-client", handover_error: { step: "create_client", error: "email_taken", message: "secret detail", retryable: false } });
    expect(failed).toContain("We&#x27;re setting up your account.");
    expect(failed).not.toContain("email_taken");
    expect(failed).not.toContain("secret detail");
  });

  it("a sent Labb card quote asks for a start date and the autopay consent", async () => {
    const html = await render({ status: "sent" }, { open: "1" });
    expect(html).toContain('name="start_date"');
    expect(html).toContain('name="autopay"');
    expect(html).toContain(AUTOPAY_CONSENT_TEXT.replace(/'/g, "&#x27;"));
    expect(html).toContain("Sign and save your card");
    expect(html).toContain(NEW_FLOW_BILLING_NOTE);
    expect(html).not.toContain("Due at acceptance");
  });

  it("a sent labb-invoice quote has no start date or consent", async () => {
    const html = await render({ status: "sent", payment_mode: "labb-invoice" }, { open: "1" });
    expect(html).not.toContain('name="start_date"');
    expect(html).not.toContain('name="autopay"');
  });
});
