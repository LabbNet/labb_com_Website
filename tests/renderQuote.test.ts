import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LeadRow } from "@/lib/leads";
import { NEW_FLOW_BILLING_NOTE } from "@/lib/leadToClient";
import { DEFAULT_TEMPLATE, renderQuote, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";

// renderQuote for a quote that isn't on the new flow must stay byte-identical (stored html and
// signed_hash are never touched). The snapshot was taken before the lead-to-client wording change.
const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://freddy.example.test";
  process.env.FREDDY_ONBOARDING_SECRET = "o".repeat(40);
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const D = (s: string) => new Date(s);
export const fixtureQuote = (over: Partial<SalesQuote> = {}): SalesQuote =>
  ({
    id: "812", lead_id: "4410", kind: "clinic", title: "Labb Station for Example Clinic", status: "signed", template_id: null,
    html: DEFAULT_TEMPLATE, price_level: "under100", rep_id: null, token: "t".repeat(32), expires_on: D("2027-01-31T00:00:00Z"),
    notes: null, sent_at: D("2026-12-01T15:00:00Z"), first_opened_at: null, last_opened_at: null, open_count: 1,
    signed_at: D("2026-12-09T15:00:00Z"), signed_name: "Pat Tester", signed_title: "Owner", signature_png: null, signed_ip: "203.0.113.5",
    signed_hash: null, paid_at: null, paid_cents: null, stripe_session: null, created_at: D("2026-12-01T14:00:00Z"), updated_at: D("2026-12-09T15:00:00Z"),
    member_id: null, payment_mode: "labb-card", service_level: "sl1", saas_term: "quarterly", ship_per_box: 1476,
    flow: null, start_date: null, stripe_payment_method: null, card_session: null, consent_text: null, consent_at: null,
    handover_body: null, handover_attempts: 0, handover_next_at: null, handover_claimed_at: null, handover_error: null,
    handover_result: null, handover_alerted_at: null, started_at: null,
    ...over,
  }) as SalesQuote;

const item = (o: Partial<QuoteItem>): QuoteItem =>
  ({ id: "1", quote_id: "812", price_item_id: "17", name: "Line", sku: null, category: "readers", description: null, unit: "each",
    unit_cents: 0, qty: 0, min_qty: 0, adjustable: true, billing: "once", sort: 10, ...o }) as QuoteItem;

export const fixtureItems: QuoteItem[] = [
  item({ id: "1", name: "Labb software", sku: "SAAS", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly", sort: 10 }),
  item({ id: "2", name: "12 panel cup", sku: "RK-12", category: "rapid-kits", unit: "test", unit_cents: 450, qty: 4, sort: 20 }),
  item({ id: "3", name: "Reader", sku: "RD-1", category: "readers", unit: "each", unit_cents: 49900, qty: 1, sort: 30 }),
  item({ id: "4", name: "Regulated (DOT) lab test", sku: "LAB-DOT", category: "lab-mro", unit: "test", unit_cents: 3500, qty: 0, billing: "invoiced", sort: 40 }),
];

export const fixtureLead = {
  id: "4410", type: "contact", segment: "collection-site", first_name: "Pat", last_name: "Tester", email: "pat@example.test",
  company: "Example Clinic", phone: "5015550100", city: "Little Rock", state: "AR", data: {},
} as unknown as LeadRow;

describe("renderQuote", () => {
  it("is unchanged for a signed quote that isn't on the new flow", () => {
    expect(renderQuote(fixtureQuote(), fixtureItems, fixtureLead, null)).toMatchSnapshot();
  });

  it("uses the new-flow wording for a lead-to-client quote, even with the flag off", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    const out = renderQuote(fixtureQuote({ flow: "lead-to-client", status: "scheduled" }), fixtureItems, fixtureLead, null);
    expect(out.split(NEW_FLOW_BILLING_NOTE).length - 1).toBe(1);
    expect(out).not.toContain("Due at acceptance");
    expect(out).not.toContain("$14.76 per box");
    expect(out.toLowerCase()).not.toContain("added at checkout");
    expect(out).toContain('<td class="num">Shipping</td>');
  });

  it("uses the new-flow wording for an unsigned Labb card quote while the flag is on", () => {
    const out = renderQuote(fixtureQuote({ status: "sent", signed_at: null, signed_name: null }), fixtureItems, fixtureLead, null);
    expect(out).toContain(NEW_FLOW_BILLING_NOTE);
    expect(out).not.toContain("Due at acceptance");
  });
});
