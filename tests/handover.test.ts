import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The C3 handover body, how Freddy's answers are classified, the HTTP post and the backoff/alert rules.
// Pure: no database. Fetch is always faked.
import {
  HANDOVER_BACKOFF_MIN, buildHandoverBody, classifyHandoverResponse, handoverLines, nextRetryAt, postHandover, shouldAlert,
} from "@/lib/handover";
import { AUTOPAY_CONSENT_TEXT } from "@/lib/leadToClient";
import type { LeadRow } from "@/lib/leads";
import type { QuoteItem, SalesQuote } from "@/lib/salesQuotes";

const ENV_KEYS = ["FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
const SECRET = "s".repeat(40);
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.FREDDY_API_BASE_URL = "https://billing.example.test/";
  process.env.FREDDY_ONBOARDING_SECRET = SECRET;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const addr = { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" };
const quote = (over: Partial<SalesQuote> = {}) =>
  ({
    id: "812", lead_id: "4410", created_at: new Date("2026-12-09T14:00:00Z"), status: "scheduled", flow: "lead-to-client", saas_term: "quarterly", price_level: "over100",
    start_date: new Date("2027-01-04T00:00:00Z"), signed_name: "Ann Lee", signed_ip: "203.0.113.5", signed_agent: "TestBrowser/1.0",
    billing: { email: "billing@acme.test", phone: "+1 (501) 555-0100", bill: addr, ship: null },
    stripe_customer: "cus_test1", stripe_payment_method: "pm_test1",
    consent_text: AUTOPAY_CONSENT_TEXT, consent_at: new Date("2026-12-09T15:00:00Z"),
    ...over,
  }) as unknown as SalesQuote;
const lead = (over: Partial<LeadRow> = {}) =>
  ({ id: "4410", first_name: "Ann", last_name: "Lee", email: "Ann@Acme.test", phone: "501-555-0100", company: "Acme Clinic", ...over }) as unknown as LeadRow;
let n = 0;
const item = (over: Partial<QuoteItem>) =>
  ({ id: String(++n), quote_id: "812", price_item_id: null, name: "Line", sku: null, category: "services", description: null, unit: null,
    unit_cents: 0, qty: 0, min_qty: 0, adjustable: false, billing: "once", sort: n * 10, excluded: false, ...over }) as QuoteItem;

const KIT = item({ price_item_id: "17", sku: "RK-12", name: "12 panel cup", category: "rapid-kits", unit: "box", unit_cents: 450, qty: 4, billing: "once" });
const SAAS = item({ price_item_id: "3", sku: "SAAS", name: "Labb software", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly" });
const LAB = item({ price_item_id: "40", sku: "LAB-DOT", name: "DOT lab test", category: "lab-mro", unit: "test", unit_cents: 3500, qty: 0, billing: "invoiced" });
const SETUP = item({ price_item_id: "50", sku: "SETUP", name: "Setup", category: "services", unit: "each", unit_cents: 0, qty: 1, billing: "once" });

const keys = (o: object) => Object.keys(o).sort();

describe("buildHandoverBody (golden, contract C3)", () => {
  const body = buildHandoverBody(quote(), [KIT, SAAS, LAB, SETUP], lead(), "rep@labb.com");

  it("matches the C3 example", () => {
    const place = { address: "1 Main St", address2: "", city: "Little Rock", state: "AR", zip: "72201" };
    expect(body).toEqual({
      quote_id: 812, quote_number: "Q-2026-1012", lead_id: 4410, start_date: "2027-01-04",
      company: "Acme Clinic", phone: "5015550100",
      bill_to: place, ship_to: place,
      owner: { first_name: "Ann", last_name: "Lee", email: "ann@acme.test", phone: "5015550100" },
      rep_email: "rep@labb.com",
      lines: [
        { price_item_id: 17, sku: "RK-12", name: "12 panel cup", unit: "test", qty: 100, unit_cents: 450, billing: "once" },
        { price_item_id: 3, sku: "SAAS", name: "Labb software", unit: "location", qty: 2, unit_cents: 9900, billing: "monthly" },
        { price_item_id: 40, sku: "LAB-DOT", name: "DOT lab test", unit: "test", qty: 0, unit_cents: 3500, billing: "invoiced" },
        { price_item_id: 50, sku: "SETUP", name: "Setup", unit: "each", qty: 1, unit_cents: 0, billing: "once" },
      ],
      saas_term: "quarterly", saas_discount_pct: 5,
      stripe: { customer_id: "cus_test1", payment_method_id: "pm_test1" },
      consent: { text: AUTOPAY_CONSENT_TEXT, accepted_at: "2026-12-09T15:00:00.000Z", ip: "203.0.113.5", user_agent: "TestBrowser/1.0" },
      price_level: "over100",
    });
    expect(typeof body.quote_id).toBe("number");
    expect(typeof body.lines[0].price_item_id).toBe("number");
  });

  it("has exactly the contract's keys at every level", () => {
    const j = JSON.parse(JSON.stringify(body));
    expect(keys(j)).toEqual(keys({
      quote_id: 0, quote_number: 0, lead_id: 0, start_date: 0, company: 0, phone: 0, bill_to: 0, ship_to: 0, owner: 0, rep_email: 0, lines: 0,
      saas_term: 0, saas_discount_pct: 0, stripe: 0, consent: 0, price_level: 0,
    }));
    for (const k of ["bill_to", "ship_to"]) expect(keys(j[k])).toEqual(["address", "address2", "city", "state", "zip"]);
    expect(keys(j.owner)).toEqual(["email", "first_name", "last_name", "phone"]);
    expect(keys(j.stripe)).toEqual(["customer_id", "payment_method_id"]);
    expect(keys(j.consent)).toEqual(["accepted_at", "ip", "text", "user_agent"]);
    for (const l of j.lines) expect(keys(l)).toEqual(["billing", "name", "price_item_id", "qty", "sku", "unit", "unit_cents"]);
  });

  it("falls back to the signer's name, the company phone and info@labb.com", () => {
    const b = buildHandoverBody(quote({ signed_name: "Pat Q Tester" }), [KIT], lead({ first_name: null, last_name: null, phone: null, company: null }), "");
    expect(b.owner).toMatchObject({ first_name: "Pat", last_name: "Q Tester", phone: "5015550100" });
    expect(b.rep_email).toBe("info@labb.com");
    expect(b.company).toBeTruthy();
  });

  it("uses the shipping address when there is one", () => {
    const ship = { address1: "9 Dock Rd", address2: "Bay 2", city: "Conway", state: "AR", zip: "72032" };
    const b = buildHandoverBody(quote({ billing: { email: "b@acme.test", phone: "5015550100", bill: addr, ship } }), [KIT], lead(), "rep@labb.com");
    expect(b.ship_to).toEqual({ address: "9 Dock Rd", address2: "Bay 2", city: "Conway", state: "AR", zip: "72032" });
    expect(b.bill_to.address).toBe("1 Main St");
  });
});

describe("handoverLines", () => {
  it("drops excluded lines and qty-0 once and monthly lines; keeps a custom line's null price item", () => {
    const lines = handoverLines([
      item({ name: "Excluded", qty: 3, unit_cents: 100, excluded: true }),
      item({ name: "Zero reader", category: "readers", qty: 0, unit_cents: 49900 }),
      item({ name: "Zero software", category: "saas", qty: 0, unit_cents: 9900, billing: "monthly" }),
      item({ name: "Custom thing", qty: 2, unit_cents: 1500, price_item_id: null }),
    ]);
    expect(lines.map((l) => l.name)).toEqual(["Custom thing"]);
    expect(lines[0].price_item_id).toBeNull();
  });
});

describe("classifyHandoverResponse", () => {
  it("started, ignoring services_invoice_id", () => {
    expect(classifyHandoverResponse(200, { status: "started", client_id: 1, order_id: 2, subscription_id: 3, services_invoice_id: "QB-1" }))
      .toEqual({ kind: "started", result: { client_id: 1, order_id: 2, subscription_id: 3 } });
  });
  it("a failed step, not retryable", () => {
    expect(classifyHandoverResponse(200, { status: "failed", step: "create_client", error: "email_taken", message: "m", retryable: false }))
      .toEqual({ kind: "failed", retryable: false, step: "create_client", error: "email_taken", message: "m" });
  });
  it("a failed step, retryable", () => {
    expect(classifyHandoverResponse(200, { status: "failed", step: "billing", error: "stripe", message: "m", retryable: true }))
      .toMatchObject({ kind: "failed", retryable: true, step: "billing" });
  });
  it("422 invalid names the field", () => {
    const o = classifyHandoverResponse(422, { error: "invalid", field: "owner.email" });
    expect(o).toMatchObject({ kind: "failed", retryable: false, error: "invalid" });
    expect(o.kind === "failed" && o.message).toContain("owner.email");
  });
  it("409: conflict is final, in_progress retries (A5)", () => {
    expect(classifyHandoverResponse(409, { error: "idempotency_conflict" })).toMatchObject({ kind: "failed", retryable: false, error: "idempotency_conflict" });
    expect(classifyHandoverResponse(409, { error: "in_progress" })).toMatchObject({ kind: "failed", retryable: true, error: "in_progress" });
  });
  it("401 and 503 are configuration: retryable", () => {
    expect(classifyHandoverResponse(401, { error: "unauthorized" })).toMatchObject({ kind: "failed", retryable: true });
    expect(classifyHandoverResponse(503, { error: "not_configured" })).toMatchObject({ kind: "failed", retryable: true });
  });
  it("502 with an HTML body is retryable", () => {
    expect(classifyHandoverResponse(502, "<html>")).toMatchObject({ kind: "failed", retryable: true });
  });
});

describe("postHandover", () => {
  it("posts the exact body with the three headers", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "started", client_id: 9, order_id: null, subscription_id: null }), { status: 200 }));
    const raw = '{"quote_id":812}';
    const o = await postHandover("812", raw, f as unknown as typeof fetch);
    expect(o).toEqual({ kind: "started", result: { client_id: 9, order_id: null, subscription_id: null } });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://billing.example.test/api/v1/onboarding/handover");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(raw);
    const h = new Headers(init.headers);
    expect(h.get("content-type")).toBe("application/json");
    expect(h.get("x-labb-onboarding-secret")).toBe(SECRET);
    expect(h.get("x-idempotency-key")).toBe("quote-812");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
  it("a timeout is a retryable network failure", async () => {
    const f = vi.fn(async () => { throw new DOMException("The operation timed out.", "TimeoutError"); });
    expect(await postHandover("812", "{}", f as unknown as typeof fetch)).toMatchObject({ kind: "failed", retryable: true, error: "network" });
  });
  it("not configured: no fetch, retryable", async () => {
    delete process.env.FREDDY_ONBOARDING_SECRET;
    const f = vi.fn();
    expect(await postHandover("812", "{}", f as unknown as typeof fetch)).toMatchObject({ kind: "failed", retryable: true, error: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("backoff and alerts", () => {
  const t0 = new Date("2027-01-04T05:05:00Z");
  it("nextRetryAt follows the schedule, then stops", () => {
    expect(HANDOVER_BACKOFF_MIN).toEqual([5, 15, 60, 180, 360, 720]);
    expect(nextRetryAt(1, t0)).toEqual(new Date(t0.getTime() + 5 * 60_000));
    expect(nextRetryAt(6, t0)).toEqual(new Date(t0.getTime() + 720 * 60_000));
    expect(nextRetryAt(7, t0)).toBeNull();
  });
  it("shouldAlert: non-retryable, the 3rd attempt, and when auto-retry stops", () => {
    expect(shouldAlert(1, false, false)).toBe(true);
    expect(shouldAlert(3, true, false)).toBe(true);
    expect(shouldAlert(7, true, true)).toBe(true);
    expect(shouldAlert(1, true, false)).toBe(false);
    expect(shouldAlert(2, true, false)).toBe(false);
    expect(shouldAlert(4, true, false)).toBe(false);
  });
});
