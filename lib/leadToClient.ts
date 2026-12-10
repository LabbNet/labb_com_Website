// Lead to client (LC-1): a card-paid quote saves its card at signing, picks a start date and is handed
// to Labb's billing system on that date. This module holds the release flag, the consent wording and
// the America/New_York date rules. Client-facing copy says "Labb", never the billing system's name.
import { NEW_FLOW_BILLING_NOTE, NEW_FLOW_SHIPPING } from "@/lib/leadToClientCopy";
import { configuredSecret } from "@/lib/sharedSecret";
import type { SalesQuote } from "@/lib/salesQuotes";

/** Stripe metadata kind for the customer, Checkout session and SetupIntent of this flow. */
export const LC_KIND = "lead-to-client";

/** The latest start date a lead may pick, in days after today (ET). */
export const START_DATE_MAX_DAYS = 90;

/**
 * Verbatim copy of the billing system's autopay consent (invoice_billing/autopay.rs consent_text(false),
 * commit 7f2bf9c0). One source of wording, so what the client agrees to matches what they are charged under.
 */
export const AUTOPAY_CONSENT_TEXT =
  "I authorize Ramsey Diagnostics Corporation d.b.a. Labb to save this card and charge it for the full balance of each future Labb invoice, when the invoice is created. This continues until I turn autopay off, which I can do at any time from the link in any autopay receipt or by emailing billing@labb.com. I'll get a receipt by email for every payment.";

// Contract O4 wording lives in an import-free module so client components can use it too.
export { NEW_FLOW_BILLING_NOTE, NEW_FLOW_SHIPPING };

/** Base URL and secret for the handover link, or null when either is missing or unsafe. */
export function freddyConfig(): { baseUrl: string; secret: string } | null {
  const secret = configuredSecret(process.env.FREDDY_ONBOARDING_SECRET);
  const raw = (process.env.FREDDY_API_BASE_URL ?? "").trim();
  if (!secret || !raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (!(u.protocol === "https:" || (u.protocol === "http:" && local))) return null;
  return { baseUrl: raw.replace(/\/+$/, ""), secret };
}

/**
 * The release flag. Read at call time (not via commerce.stripeEnabled, fixed at module load) so it
 * can be toggled. Needs LEAD_TO_CLIENT=on, Stripe and the handover link configured.
 */
export function leadToClientEnabled(): boolean {
  return (
    (process.env.LEAD_TO_CLIENT ?? "").trim() === "on" &&
    Boolean((process.env.STRIPE_SECRET_KEY ?? "").trim()) &&
    freddyConfig() !== null
  );
}

/** Whether a quote being signed now goes through the new flow. CPP member quotes never do (contract O3). */
export function usesHandoverFlow(q: Pick<SalesQuote, "payment_mode" | "member_id">): boolean {
  return leadToClientEnabled() && q.payment_mode === "labb-card" && !q.member_id;
}

const UNSIGNED = ["draft", "sent", "viewed"];

/** Whether to show new-flow wording: signed under the new flow, or not yet signed and would be. */
export function isNewFlowQuote(q: Pick<SalesQuote, "flow" | "status" | "payment_mode" | "member_id">): boolean {
  if (q.flow === "lead-to-client") return true;
  return !q.flow && UNSIGNED.includes(q.status) && usesHandoverFlow(q);
}

const etParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's date in America/New_York, as YYYY-MM-DD. */
export function todayEt(now: Date = new Date()): string {
  const p = Object.fromEntries(etParts.formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** YYYY-MM-DD of a Date as UTC. postgres parses `date` columns as UTC midnight. */
export const ymd = (d: Date): string => d.toISOString().slice(0, 10);

function parseYmd(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return ymd(d) === s ? d : null;
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(s: string, days: number): string {
  const d = parseYmd(s);
  if (!d) throw new Error(`addDays: bad date ${s}`);
  return ymd(new Date(d.getTime() + days * 86400000));
}

/** A real calendar date from today through today + START_DATE_MAX_DAYS (both YYYY-MM-DD, ET). */
export function validStartDate(s: string, today: string): boolean {
  if (!parseYmd(s) || !parseYmd(today)) return false;
  return s >= today && s <= addDays(today, START_DATE_MAX_DAYS);
}


/**
 * New-flow wording for a quote document (contract O4): the "Due at acceptance" (or station template
 * "Total due at order") row becomes one row holding NEW_FLOW_BILLING_NOTE, the flat per-box shipping and
 * "taxes at checkout" sentences go, the tax row goes, and shipping reads "Standard UPS rates".
 * Works on a template with placeholders. Stored quote html is never changed, only what is shown.
 */
export function newFlowCopy(html: string): string {
  let placed = false;
  let out = html.replace(
    /<tr class="(due|grand)">\s*<td>\s*(?:Due at acceptance|Total due at order[^<]*)<\/td>\s*<td class="num">[^<]*<\/td>\s*<\/tr>/g,
    (_m, cls: string) => {
      if (placed) return "";
      placed = true;
      return `<tr class="${cls}"><td colspan="2">${NEW_FLOW_BILLING_NOTE}</td></tr>`;
    },
  );
  out = out
    .replace(/\s*<tr>\s*<td>\s*Tax\s*<\/td>\s*<td class="num">\s*Added at checkout\s*<\/td>\s*<\/tr>/gi, "")
    .replace(/(<td>\s*Shipping\s*<\/td>\s*<td class="num">)\s*Added at checkout\s*(<\/td>)/gi, `$1${NEW_FLOW_SHIPPING}$2`)
    .replace(/\{\{\s*shipping_total\s*\}\}/g, NEW_FLOW_SHIPPING)
    .replace(/Software is billed monthly after the first month\.?\s*/g, "")
    .replace(/Shipping on test kits is \$[\d.]+ per box of 25\.?\s*/g, "")
    .replace(/Shipping is \$[\d.]+ per box of 25 test kits and is included in the total\.?\s*/g, "")
    .replace(/Shipping and applicable taxes are shown separately\.?\s*/g, "")
    .replace(/Applicable taxes are added at checkout\.?\s*/g, "")
    .replace(/\s*<li>\s*<\/li>/g, "");
  return out;
}
