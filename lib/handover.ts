// Lead to client: the handover request (contract C3) labb.com sends to Labb's billing system on a quote's
// start date, how its answers are read, and the retry and alert schedule. No database access here, and
// everything except postHandover is pure. This text is for staff and servers only, never for clients.
import { leadName, type LeadRow } from "@/lib/leads";
import { freddyConfig, ymd } from "@/lib/leadToClient";
import { packOf, quoteNumber, termInfo, type Address, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";

export type HandoverLine = {
  price_item_id: number | null;
  sku: string | null;
  name: string;
  unit: string | null;
  qty: number;
  unit_cents: number;
  billing: "once" | "monthly" | "invoiced";
};

type Place = { address: string; address2: string; city: string; state: string; zip: string };

/** Exactly the C3 JSON shape (plus O2 price_level; A8 drops services_invoice_id from the answer). */
export type HandoverBody = {
  quote_id: number;
  /** A17: the number staff and the client see (Q-2026-0201); Freddy puts it in the first order's notes. */
  quote_number: string;
  lead_id: number;
  start_date: string;
  company: string;
  phone: string;
  bill_to: Place;
  ship_to: Place;
  owner: { first_name: string; last_name: string; email: string; phone: string };
  rep_email: string;
  lines: HandoverLine[];
  saas_term: "monthly" | "quarterly" | "yearly";
  saas_discount_pct: number;
  stripe: { customer_id: string | null; payment_method_id: string | null };
  consent: { text: string | null; accepted_at: string | null; ip: string | null; user_agent: string | null };
  price_level: "under100" | "over100";
};

export type HandoverOutcome =
  | { kind: "started"; result: NonNullable<SalesQuote["handover_result"]> }
  | { kind: "failed"; retryable: boolean; step: string | null; error: string; message: string };

/**
 * The quote's lines as the billing system takes them. Excluded lines and empty once/monthly lines are
 * dropped; invoiced (lab/MRO) lines always go, whatever their qty (A8); $0 once lines go as is (A7).
 * Rapid kits are stored as boxes of 25 at a per-test price, so they go as tests.
 */
export function handoverLines(items: QuoteItem[]): HandoverLine[] {
  return items
    .filter((i) => !i.excluded && (i.billing === "invoiced" || i.qty > 0))
    .map((i) => ({
      price_item_id: i.price_item_id ? Number(i.price_item_id) : null,
      sku: i.sku,
      name: i.name,
      unit: packOf(i) > 1 ? "test" : i.unit,
      qty: i.qty * packOf(i),
      unit_cents: i.unit_cents,
      billing: i.billing,
    }));
}

/**
 * The product categories that make up a first order (something ships). Setup and services are one-time fees,
 * not products, so they are never a shipment. Used for shipments, fees and the first-order wording; what
 * "Subscription only" leaves off is leadCanEdit in salesQuotes. Every shippable category in
 * QUOTE_PRICE_CATEGORIES is here; saas is monthly and lab-mro is billed as used.
 */
export const FIRST_ORDER_CATEGORIES: readonly string[] = ["readers", "stands", "rapid-kits"];
export const isFirstOrderProduct = (i: Pick<QuoteItem, "billing" | "category">): boolean =>
  i.billing === "once" && FIRST_ORDER_CATEGORIES.includes(i.category ?? "");

/**
 * Whether the quote, as accepted, has a first shipment: a product line (FIRST_ORDER_CATEGORIES) the billing
 * system will hold as the first order until the start date (LC-32). Lines are those handoverLines sends.
 */
export const hasFirstShipment = (items: QuoteItem[]): boolean => items.some((i) => !i.excluded && i.qty > 0 && isFirstOrderProduct(i));

const last10 = (s: string | null | undefined) => (s || "").replace(/\D/g, "").slice(-10);
const place = (a: Address): Place => ({ address: a.address1, address2: a.address2 ?? "", city: a.city, state: a.state, zip: a.zip });

/** The quote's own data can't make a handover body (no billing record, start date or lead). Staff must fix it. */
export class InvalidQuote extends Error {
  override name = "InvalidQuote";
}

/** The C3 body for a scheduled quote. Owner is the lead's contact (A9). */
export function buildHandoverBody(q: SalesQuote, items: QuoteItem[], lead: LeadRow, repEmail: string): HandoverBody {
  const b = q.billing;
  if (!b) throw new InvalidQuote(`Quote ${q.id} has no billing record`);
  if (!q.start_date) throw new InvalidQuote(`Quote ${q.id} has no start date`);
  const [first, ...rest] = (q.signed_name || "").trim().split(/\s+/);
  const phone = last10(b.phone);
  const agent = (q as SalesQuote & { signed_agent?: string | null }).signed_agent ?? null;
  return {
    quote_id: Number(q.id),
    quote_number: quoteNumber(q),
    lead_id: Number(q.lead_id),
    start_date: ymd(new Date(q.start_date)),
    company: lead.company || leadName(lead),
    phone,
    bill_to: place(b.bill),
    ship_to: place(b.ship ?? b.bill),
    owner: {
      first_name: lead.first_name || first || "",
      last_name: lead.last_name || rest.join(" "),
      email: lead.email.toLowerCase(),
      phone: last10(lead.phone) || phone,
    },
    rep_email: repEmail || "info@labb.com",
    lines: handoverLines(items),
    saas_term: termInfo(q.saas_term).value,
    saas_discount_pct: Math.round(termInfo(q.saas_term).discount * 100),
    stripe: { customer_id: q.stripe_customer ?? null, payment_method_id: q.stripe_payment_method },
    consent: {
      text: q.consent_text,
      accepted_at: q.consent_at ? new Date(q.consent_at).toISOString() : null,
      ip: q.signed_ip,
      user_agent: agent,
    },
    price_level: q.price_level,
  };
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const failed = (retryable: boolean, error: string, message: string, step: string | null = null): HandoverOutcome =>
  ({ kind: "failed", retryable, step, error, message });

/** Reads the billing system's answer. Anything unexpected is retryable: the same body resumes (A5). */
export function classifyHandoverResponse(status: number, json: unknown): HandoverOutcome {
  const o = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const error = str(o.error);
  if (status === 200 && o.status === "started") {
    const client = num(o.client_id);
    if (client === null) return failed(true, "bad_response", "Started without a client id");
    return { kind: "started", result: { client_id: client, order_id: num(o.order_id), subscription_id: num(o.subscription_id) } };
  }
  if (status === 200 && o.status === "failed") {
    return failed(o.retryable === true, error || "failed", str(o.message) || "The handover failed", str(o.step));
  }
  if (status === 422) {
    const field = str(o.field);
    return failed(false, error || "invalid", [str(o.message), field ? `Invalid field ${field}` : null].filter(Boolean).join(". ") || "Invalid request");
  }
  if (status === 409 && error === "in_progress") return failed(true, "in_progress", "The previous request is still running");
  if (status === 409) return failed(false, error || "conflict", str(o.message) || "The request body differs from the first send");
  if (status === 400) return failed(false, error || "bad_request", str(o.message) || "Bad request");
  // 401/503 are configuration and resume once fixed; 5xx and anything else are retried on the backoff.
  return failed(true, error || `http_${status}`, str(o.message) || `HTTP ${status}`);
}

/** Posts a stored body, byte for byte, under quote-<id>. Each attempt is capped at 120 seconds. */
export async function postHandover(quoteId: string, body: string, fetchImpl: typeof fetch = fetch): Promise<HandoverOutcome> {
  const cfg = freddyConfig();
  if (!cfg) return failed(true, "not_configured", "The billing link is not configured");
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/api/v1/onboarding/handover`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Labb-Onboarding-Secret": cfg.secret, "X-Idempotency-Key": `quote-${quoteId}` },
      body,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return failed(true, "network", timeout ? "No answer within 120 seconds" : e instanceof Error ? e.message.slice(0, 300) : "Network error");
  }
  const text = await res.text().catch(() => "");
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON (a proxy error page): classified by status alone.
  }
  return classifyHandoverResponse(res.status, json);
}

/** Minutes to wait after the 1st, 2nd, … failed attempt. After the last one, auto-retry stops. */
export const HANDOVER_BACKOFF_MIN = [5, 15, 60, 180, 360, 720];

/** When to retry after `failedAttempts` failures, or null once the schedule is used up. */
export function nextRetryAt(failedAttempts: number, now: Date): Date | null {
  const i = Math.max(1, failedAttempts) - 1;
  if (i >= HANDOVER_BACKOFF_MIN.length) return null;
  return new Date(now.getTime() + HANDOVER_BACKOFF_MIN[i] * 60_000);
}

/** Staff hear once at the 3rd failed attempt and once when auto-retry stops, or at once when it won't retry. */
export function shouldAlert(failedAttempts: number, retryable: boolean, exhausted: boolean): boolean {
  return !retryable || exhausted || failedAttempts === 3;
}

// ---- Contract C5: moving the start date after the handover (LC-32) ----

export type StartDateOutcome =
  | { kind: "ok"; start_date: string; order_release_on: string | null }
  | { kind: "already_started" }
  | { kind: "invalid" }
  | { kind: "try_later"; reason: string };

/**
 * Asks the billing system to move a handed-over quote's start date (its first bill and any held first
 * order, together). 409 already_started: billing has run or the first order has gone. 422: a bad or
 * past date. 404 (the handover hasn't landed yet), 401, 5xx and network errors: try again later.
 * The idempotency key names the quote and the date, so a repeat of the same change is a 200.
 */
export async function sendStartDate(
  cfg: { baseUrl: string; secret: string } | null,
  quoteId: string,
  startYmd: string,
  fetchImpl: typeof fetch = fetch,
): Promise<StartDateOutcome> {
  if (!cfg) return { kind: "try_later", reason: "not_configured" };
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/api/v1/onboarding/start-date`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Labb-Onboarding-Secret": cfg.secret, "X-Idempotency-Key": `quote-${quoteId}-start-${startYmd}` },
      body: JSON.stringify({ quote_id: Number(quoteId), start_date: startYmd }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    return { kind: "try_later", reason: e instanceof Error ? `network: ${e.message.slice(0, 200)}` : "network" };
  }
  const text = await res.text().catch(() => "");
  let o: Record<string, unknown> = {};
  try {
    const j = JSON.parse(text);
    if (j && typeof j === "object") o = j as Record<string, unknown>;
  } catch {
    // Not JSON: read by status alone.
  }
  if (res.status === 200) {
    const sd = str(o.start_date);
    return { kind: "ok", start_date: sd && /^\d{4}-\d{2}-\d{2}$/.test(sd) ? sd : startYmd, order_release_on: str(o.order_release_on) };
  }
  if (res.status === 409) return { kind: "already_started" };
  if (res.status === 422) return { kind: "invalid" };
  return { kind: "try_later", reason: str(o.error) || `http_${res.status}` };
}
