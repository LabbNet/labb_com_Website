import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { leadName, logLeadEvent, type LeadRow } from "@/lib/leads";
import { absoluteUrl } from "@/lib/site";
import { kits, type Kit } from "@/lib/kits";
import { kitFor } from "@/lib/cppPricing";
import { renderQuoteV2, softwareFits, prospectFor, type Provider } from "@/lib/quoteDocument";
import type { QuoteContract, SignedContract } from "@/lib/quoteContracts";
import { isNewFlowQuote, NEW_FLOW_BILLING_NOTE, newFlowCopy } from "@/lib/leadToClient";

// ---- Labb sales quotes ----
// A rep builds a quote for a lead (clinic, employer or custom) from an HTML template and the price list,
// edits it by hand or with AI prompts, approves and sends it. The lead opens it on labb.com/quote/<token>,
// adjusts quantities, signs and pays what's due today. Lab and MRO services are invoiced later as used.

export const QUOTE_KINDS = [
  { value: "clinic", label: "Clinic or testing site", blurb: "Labb Station, readers, stands, rapid kits and lab services for a clinic." },
  { value: "employer", label: "Employer", blurb: "LabbHR, rapid kits and lab services for an employer's program." },
  { value: "custom", label: "Custom", blurb: "Start empty and add exactly what the lead needs." },
] as const;
export type QuoteKind = (typeof QUOTE_KINDS)[number]["value"];
export const isQuoteKind = (v: unknown): v is QuoteKind => QUOTE_KINDS.some((k) => k.value === v);

// Labb quote pricing has two tiers by monthly kit volume. Reps adjust individual lines when needed.
// (CPP prices are CPP members' cost and are never used for Labb quotes.)
export const PRICE_LEVELS = [
  { value: "under100", label: "Under 100 kits per month" },
  { value: "over100", label: "100+ kits per month" },
] as const;
export type PriceLevel = (typeof PRICE_LEVELS)[number]["value"];
export const isPriceLevel = (v: unknown): v is PriceLevel => PRICE_LEVELS.some((k) => k.value === v);
export const defaultLevel = (_k: QuoteKind): PriceLevel => "under100";
export const QUOTE_PRICE_CATEGORIES = [
  { value: "saas", label: "Software" }, { value: "services", label: "Setup and services" }, { value: "readers", label: "Readers and systems" },
  { value: "stands", label: "Stands and accessories" }, { value: "rapid-kits", label: "Rapid test kits" }, { value: "lab-mro", label: "Lab tests and MRO (billed as used)" },
] as const;

export const QUOTE_STATUS: Record<string, string> = {
  draft: "Draft", sent: "Sent", viewed: "Opened", signed: "Signed, awaiting payment", paid: "Accepted and paid", declined: "Declined", expired: "Expired",
  scheduled: "Scheduled (card saved)", started: "Started", handover_failed: "Setup failed",
};
// Every status a signed quote can be in. A quote in any of them can no longer be edited.
export const SIGNED_STATES = ["signed", "paid", "scheduled", "started", "handover_failed"] as const;
export const isLockedStatus = (s: string) => (SIGNED_STATES as readonly string[]).includes(s);
export const BILLING_LABEL: Record<string, string> = { once: "One time", monthly: "Monthly", invoiced: "Billed as used" };

// CPP member quotes: who collects the amount due at acceptance, and which CPP service level sets the member's cost.
export const PAYMENT_MODES = [
  { value: "labb-card", label: "Client pays Labb by credit card", short: "Labb, by card" },
  { value: "labb-invoice", label: "Client pays Labb by invoice", short: "Labb, by invoice" },
  { value: "partner", label: "Client pays me (the CPP member)", short: "CPP member" },
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number]["value"];
export const isPaymentMode = (v: unknown): v is PaymentMode => PAYMENT_MODES.some((m) => m.value === v);
export const SERVICE_LEVELS = [{ value: "sl1", label: "Service Level 1" }, { value: "sl3", label: "Service Level 3" }] as const;
export type ServiceLevel = (typeof SERVICE_LEVELS)[number]["value"];
export const isServiceLevel = (v: unknown): v is ServiceLevel => SERVICE_LEVELS.some((m) => m.value === v);
// Where staff or the CPP member who owns a quote edit it.
export const quoteEditPath = (q: { id: string; member_id?: string | null }) => (q.member_id ? `/members/sales-quotes/${q.id}` : `/admin/sales-quotes/${q.id}`);

// CPP members quote employers, treatment centers and corrections agencies. Clinics and collection sites are quoted by Labb only.
export const CPP_QUOTE_SEGMENTS = ["employer", "treatment", "corrections"] as const;
export const cppCanQuote = (segment: string | null | undefined) => (CPP_QUOTE_SEGMENTS as readonly string[]).includes(String(segment || ""));

// A CPP member's starting client price for each quote product: the MSRP on the linked CPP price item (never Labb's own price).
export async function partnerStartPrices(level: ServiceLevel): Promise<Map<string, number | null>> {
  const rows = await sql()<{ id: string; m1: number | null; m3: number | null }[]>`
    select q.id::text, c.sl1_msrp_cents as m1, c.sl3_msrp_cents as m3 from quote_price_items q left join cpp_price_items c on c.id = q.cpp_item_id`;
  return new Map(rows.map((r) => [r.id, level === "sl3" ? r.m3 ?? r.m1 : r.m1 ?? r.m3]));
}
// Reprice a CPP member's new quote: every product line starts at its MSRP, or at $0 and removed from the quote when there's no MSRP,
// so Labb's own pricing never appears on a partner quote. Included set-up items stay as they are.
export async function partnerReprice(quoteId: string) {
  const db = sql();
  const [q] = await db<{ member_id: string | null; service_level: string }[]>`select member_id, service_level from sales_quotes where id = ${quoteId}`;
  if (!q?.member_id) return;
  const start = await partnerStartPrices(q.service_level === "sl3" ? "sl3" : "sl1");
  const lines = await db<{ id: string; price_item_id: string | null; category: string | null }[]>`select id::text, price_item_id::text, category from sales_quote_items where quote_id = ${quoteId}`;
  for (const l of lines) {
    if (l.category === "services") continue;
    const cents = l.price_item_id ? start.get(l.price_item_id) ?? null : null;
    await db`update sales_quote_items set unit_cents = ${cents ?? 0}, msrp_cents = ${cents}, excluded = ${!cents}, adjustable = ${!!cents && l.category !== "saas" && l.category !== "lab-mro"} where id = ${l.id}`;
  }
}

// A member's cost per unit for each quote product, from the linked CPP price item at the chosen service level (cents, or null).
export async function memberCosts(level: ServiceLevel): Promise<Map<string, number | null>> {
  const rows = await sql()<{ id: string; sl1: number | null; sl3: number | null }[]>`
    select q.id::text, c.sl1_cents as sl1, c.sl3_cents as sl3 from quote_price_items q left join cpp_price_items c on c.id = q.cpp_item_id`;
  return new Map(rows.map((r) => [r.id, level === "sl3" ? r.sl3 ?? r.sl1 : r.sl1 ?? r.sl3]));
}

export type SalesQuote = {
  id: string; lead_id: string; kind: QuoteKind; title: string; status: string; template_id: string | null; html: string; price_level: PriceLevel;
  rep_id: string | null; token: string; expires_on: Date; notes: string | null; sent_at: Date | null; first_opened_at: Date | null; last_opened_at: Date | null;
  open_count: number; signed_at: Date | null; signed_name: string | null; signed_title: string | null; signature_png: string | null; signed_ip: string | null;
  signed_hash: string | null; paid_at: Date | null; paid_cents: number | null; stripe_session: string | null; created_at: Date; updated_at: Date;
  member_id: string | null; payment_mode: PaymentMode; service_level: ServiceLevel; saas_term?: SaasTerm;
  expires_manual?: boolean; countersigned_at?: Date | null; stripe_subscription?: string | null; stripe_customer?: string | null; subscription_status?: string | null; countersign_png?: string | null; countersign_name?: string | null; countersign_title?: string | null; billing?: Billing | null; ship_per_box?: number;
  design?: string; platform?: string; prospect?: string; provider?: Provider | null; signed_contracts?: SignedContract[] | null;
  // Lead to client (migration 109). flow NULL = signed before release (checkout).
  flow: "checkout" | "lead-to-client" | null; start_date: Date | null; stripe_payment_method: string | null; card_session: string | null;
  consent_text: string | null; consent_at: Date | null; handover_body: string | null; handover_attempts: number;
  handover_next_at: Date | null; handover_claimed_at: Date | null;
  handover_error: { step: string | null; error: string; message: string; retryable: boolean } | null;
  handover_result: { client_id: number; order_id: number | null; subscription_id: number | null } | null;
  handover_alerted_at: Date | null; started_at: Date | null;
};
export type QuoteItem = {
  id: string; quote_id: string; price_item_id: string | null; name: string; sku: string | null; category: string | null; description: string | null; unit: string | null;
  unit_cents: number; qty: number; min_qty: number; adjustable: boolean; billing: "once" | "monthly" | "invoiced"; sort: number; excluded?: boolean; cost_cents?: number | null; drugs?: string | null; msrp_cents?: number | null;
};
export type PriceRow = { id: string; category: string; name: string; sku: string | null; description: string | null; unit: string | null; under100_cents: number | null; over100_cents: number | null; sort: number; active: boolean };

export const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
export const quoteUrl = (token: string) => absoluteUrl(`/quote/${token}`);
// Numbers start at 201 so a client never sees they got quote 1.
// CPP member quotes carry CPP in the number: Q-CPP-2026-0206.
export const quoteNumber = (q: { id: string | number; created_at: Date; member_id?: string | null }) => `Q-${q.member_id ? "CPP-" : ""}${new Date(q.created_at).getFullYear()}-${String(Number(q.id) + 200).padStart(4, "0")}`;
const fmtDay = (d: Date | string) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export function priceFor(p: Pick<PriceRow, "under100_cents" | "over100_cents">, level: PriceLevel) {
  return (level === "over100" ? p.over100_cents ?? p.under100_cents : p.under100_cents ?? p.over100_cents) ?? 0;
}
export const billingFor = (category: string | null): QuoteItem["billing"] => (category === "saas" ? "monthly" : category === "lab-mro" ? "invoiced" : "once");

// Starting line items for each kind of quote, from the active price list (quantities start at 0 for the rep to set).
async function starterItems(kind: QuoteKind) {
  if (kind === "custom") return [];
  const rows = await sql()<PriceRow[]>`select * from quote_price_items where active order by sort, name`;
  const want = (p: PriceRow) => {
    const n = `${p.name} ${p.sku || ""}`.toLowerCase();
    if (kind === "clinic") return p.category !== "saas" || !/labbhr|labbpo|labbmd/.test(n);
    return p.category === "rapid-kits" || p.category === "lab-mro" || p.category === "services" || (p.category === "saas" && /labbhr/.test(n));
  };
  const catOrder: Record<string, number> = { saas: 1, services: 2, readers: 3, stands: 4, "rapid-kits": 5, "lab-mro": 6 };
  return rows.filter(want).sort((a, b) => (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9) || a.sort - b.sort).map((p, i) => ({ p, sort: i * 10 }));
}

// What the lead can change on their quote: quantities of the priced one-time items Labb left adjustable (equipment,
// kits, other products). Never software (SaaS), included items, lab and MRO services billed as used, or lines the rep
// fixed (adjustable = false, e.g. setup and service fees). leadCanEdit is the one definition: the lead's quantities
// and "Subscription only" (which leaves off exactly these items, whatever their minimum) both use it.
// Rapid tests are sold in boxes of 25: the price is per test, the quantity is boxes.
export const KIT_BOX = 25;
export const packOf = (i: { category?: string | null }) => (i.category === "rapid-kits" ? KIT_BOX : 1);
// Shipping on test kits: a flat rate per box of 25, charged once with the order.
export const SHIP_PER_BOX = 1476;
export const kitBoxes = (items: { category?: string | null; billing: string; qty: number; unit_cents: number; excluded?: boolean }[]) =>
  items.reduce((n, i) => n + (!i.excluded && i.category === "rapid-kits" && i.billing === "once" && i.unit_cents > 0 ? Math.max(0, i.qty) : 0), 0);
export const lineCents = (i: { category?: string | null; unit_cents: number; qty: number }) => i.unit_cents * i.qty * packOf(i);

export const leadCanEdit = (i: Pick<QuoteItem, "billing" | "unit_cents" | "adjustable">) => i.billing === "once" && i.adjustable && i.unit_cents > 0;

// SaaS billing terms a clinic can choose on a Labb quote. The first period is due at acceptance.
export const SAAS_TERMS = [
  { value: "monthly", label: "Monthly", months: 1, discount: 0, period: "month" },
  { value: "quarterly", label: "Quarterly (5% off)", months: 3, discount: 0.05, period: "quarter" },
  { value: "yearly", label: "Yearly (15% off)", months: 12, discount: 0.15, period: "year" },
] as const;
export type SaasTerm = (typeof SAAS_TERMS)[number]["value"];
export const isSaasTerm = (v: unknown): v is SaasTerm => SAAS_TERMS.some((t) => t.value === v);
export const termInfo = (v: string | null | undefined) => SAAS_TERMS.find((t) => t.value === v) ?? SAAS_TERMS[0];
// Only Labb's own clinic quotes offer a choice of SaaS billing.
export const termChoice = (q: { member_id?: string | null; kind?: string }, lead?: { segment?: string | null } | null) =>
  !q.member_id && (q.kind === "clinic" || lead?.segment === "collection-site");

export const shipRate = (q?: { ship_per_box?: number | null } | null) => q?.ship_per_box ?? SHIP_PER_BOX;
export function totals(items: (Pick<QuoteItem, "unit_cents" | "qty" | "billing"> & { excluded?: boolean; category?: string | null })[], term: string = "monthly", perBox: number = SHIP_PER_BOX) {
  let once = 0, monthly = 0;
  for (const i of items) {
    if (i.excluded) continue;
    if (i.billing === "once") once += lineCents(i);
    else if (i.billing === "monthly") monthly += lineCents(i);
  }
  const t = termInfo(term);
  const saas = Math.round(monthly * t.months * (1 - t.discount)); // software due now: the first month, quarter or year
  const boxes = kitBoxes(items);
  const shipping = boxes * perBox;
  return { once, monthly, saas, term: t, saving: monthly * t.months - saas, boxes, shipping, dueToday: once + shipping + saas };
}

// ---- Templates ----
// Uploaded templates use these placeholders. Anything else in the HTML is kept as written.
export const PLACEHOLDERS: [string, string][] = [
  ["{{client_name}}", "Lead's name"], ["{{client_company}}", "Organization"], ["{{client_email}}", "Lead's email"], ["{{client_location}}", "City and state"],
  ["{{quote_title}}", "Quote title"], ["{{quote_number}}", "Quote number, like Q-2026-0012"], ["{{quote_date}}", "Date sent"], ["{{expires_on}}", "Valid until"],
  ["{{rep_name}}", "Rep's name (the CPP member on partner quotes)"], ["{{growth_note}}", "Growth paragraph for clinics, collection sites and TPAs (empty for other clients)"], ["{{client_type}}", "The client's kind of organization, plural (employers, clinics and collection sites...)"], ["{{partner_company}}", "CPP member's company (partner quotes only)"], ["{{rep_email}}", "Rep's email"], ["{{rep_phone}}", "Rep's phone"],
  ["{{client_phone}}", "Lead's phone"], ["{{locations}}", "Number of locations (from the software quantity)"],
  ["{{items_table}}", "Simple table of everything ordered: software, readers, kits, with quantities and prices"], ["{{invoiced_table}}", "Simple table of lab and MRO services billed as used"],
  ["{{price_table}}", "Detailed pricing table (class=\"price\") of everything ordered, grouped by category"],
  ["{{price_table_software}}", "Detailed table: software, readers, stands and other items"], ["{{price_table_kits}}", "Detailed table: rapid test kits"],
  ["{{price_table_mrc}}", "Detailed table: Set-up and MRC (monthly recurring fees)"], ["{{price_table_nrc}}", "Detailed table: Hardware and NRC"],
  ["{{price_table_urine}}", "Detailed table: rapid urine tests"], ["{{price_table_oral}}", "Detailed table: rapid oral fluid tests"],
  ["{{lab_table}}", "Detailed table: lab and MRO services billed as used"],
  ["{{product_modules}}", "Product pages for the test kits on the quote: one per series (UA cups, OR swabs, OraFlo), with each kit, its price and the procedure card"],
  ["{{labb_signature}}", "Labb's countersignature (the rep's saved signature, once the client signs)"], ["{{signature_block}}", "The lead's e-signature, name, title and date once signed"], ["{{client_signature}}", "Same, laid out for an agreement's client signature column"],
  ["{{effective_date}}", "Date the quote was signed (blank line until then)"],
  ["{{one_time_total}}", "One-time total"], ["{{shipping_total}}", "Shipping on test kits ($14.76 per box of 25)"], ["{{monthly_total}}", "Monthly total"], ["{{due_today}}", "Due at acceptance"],
];

export const DEFAULT_TEMPLATE = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>{{quote_title}}</title>
<style>
  body { font-family: Poppins, Arial, Helvetica, sans-serif; color: #404951; margin: 0; padding: 32px 40px; line-height: 1.55; font-size: 15px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 4px solid #CF743C; padding-bottom: 18px; }
  .brand { font-size: 30px; font-weight: 800; letter-spacing: -.5px; }
  .meta { text-align: right; font-size: 13px; color: #5f6a74; }
  h1 { font-size: 24px; margin: 28px 0 4px; }
  h2 { font-size: 17px; margin: 28px 0 10px; color: #404951; }
  .muted { color: #5f6a74; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th { text-align: left; background: #404951; color: #fff; padding: 9px 10px; font-weight: 600; }
  td { padding: 9px 10px; border-bottom: 1px solid #e3e7ea; vertical-align: top; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  .totals { margin-top: 16px; margin-left: auto; width: 320px; }
  .totals td { border: 0; padding: 4px 10px; }
  .totals tr.due td { font-weight: 700; font-size: 16px; border-top: 2px solid #CF743C; padding-top: 8px; }
  .note { background: #f4f6f7; border-left: 4px solid #CF743C; padding: 12px 16px; margin-top: 24px; font-size: 14px; }
  .foot { margin-top: 36px; font-size: 12px; color: #5f6a74; border-top: 1px solid #e3e7ea; padding-top: 12px; }
</style></head>
<body>
  <div class="top">
    <div><div class="brand">Labb</div><div class="muted">Drug testing software, readers and supplies</div></div>
    <div class="meta">Quote {{quote_number}}<br>Date: {{quote_date}}<br>Valid until: {{expires_on}}</div>
  </div>

  <h1>{{quote_title}}</h1>
  <p class="muted">Prepared for {{client_name}}, {{client_company}} · {{client_location}}</p>

  <p>Thank you for considering Labb. This quote covers the software, readers and test supplies for your program. You can adjust quantities below before you accept. Lab and MRO services are billed later, only as they are used.</p>

  <h2>Your order</h2>
  {{items_table}}
  <table class="totals">
    <tr><td>One-time items</td><td class="num">{{one_time_total}}</td></tr>
    <tr><td>Shipping</td><td class="num">{{shipping_total}}</td></tr>
    <tr><td>Software, first month</td><td class="num">{{monthly_total}}</td></tr>
    <tr class="due"><td>Due at acceptance</td><td class="num">{{due_today}}</td></tr>
  </table>

  <h2>Lab and MRO services (billed as used)</h2>
  {{invoiced_table}}

  <div class="note">Software is billed monthly after the first month. Shipping on test kits is $14.76 per box of 25. Applicable taxes are added at checkout. Prices are valid until {{expires_on}}.</div>

  <h2>Questions?</h2>
  <p>{{rep_name}} · {{rep_email}} · {{rep_phone}}</p>

  <div class="foot">Ramsey Diagnostics Corporation d/b/a Labb · 2115 Granby Street, Norfolk, VA 23517 · info@labb.com</div>
</body></html>`;

// Uploaded and AI-edited HTML is shown to leads, so scripts, embeds and event handlers are removed.
// It's also shown in a sandboxed frame that can't run scripts.
export function cleanHtml(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(iframe|object|embed|frame|frameset|applet|base|meta\s+http-equiv)[^>]*>([\s\S]*?<\/\1\s*>)?/gi, "")
    .replace(/<\/?(script|iframe|object|embed|form|input|button|textarea|select)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|action|xlink:href)\s*=\s*("|')\s*(javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1="#"')
    .slice(0, 1_500_000);
}

// Images built into an uploaded template (data: URLs) are stored once and linked, so templates stay small.
export async function extractImages(html: string) {
  const db = sql();
  const found = new Map<string, string>();
  const re = /data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)/g;
  for (const m of html.matchAll(re)) {
    if (found.has(m[0])) continue;
    const buf = Buffer.from(m[2].replace(/\s/g, ""), "base64");
    if (!buf.length || buf.length > 8_000_000) continue;
    const ext = m[1] === "svg+xml" ? "svg" : m[1] === "jpeg" ? "jpg" : m[1];
    const id = `${createHash("sha256").update(buf).digest("hex").slice(0, 24)}.${ext}`;
    await db`insert into quote_assets (id, mime, data) values (${id}, ${`image/${m[1] === "jpg" ? "jpeg" : m[1]}`}, ${buf}) on conflict (id) do nothing`;
    found.set(m[0], `/api/quote-asset/${id}`);
  }
  let out = html;
  for (const [k, v] of found) out = out.split(k).join(v);
  return { html: out, images: found.size };
}

export async function ensureDefaultTemplate() {
  const db = sql();
  const [t] = await db<{ id: string }[]>`select id::text from quote_templates order by id limit 1`;
  if (t) return t.id;
  const [n] = await db<{ id: string }[]>`insert into quote_templates (name, kind, html, notes) values ('Labb standard quote', 'any', ${DEFAULT_TEMPLATE}, 'Built-in starting template. Upload your own under Quote templates.') returning id::text`;
  return n.id;
}

type Rep = { name: string; email: string; phone: string | null; clinic?: string | null; logo_png?: string | null } | null;

function itemsTable(items: QuoteItem[]) {
  const rows = items.filter((i) => i.billing !== "invoiced" && i.qty > 0);
  if (!rows.length) return `<p class="muted">No items yet.</p>`;
  return `<table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th></tr></thead><tbody>${rows.map((i) =>
    `<tr><td><strong>${esc(i.name)}</strong>${i.sku ? ` <span class="muted">${esc(i.sku)}</span>` : ""}${i.description ? `<br><span class="muted">${esc(i.description)}</span>` : ""}</td>
      <td class="num">${packOf(i) > 1 ? `${i.qty.toLocaleString()} ${i.qty === 1 ? "box" : "boxes"}` : `${i.qty.toLocaleString()}${i.unit ? ` ${esc(i.unit)}` : ""}`}</td><td class="num">${packOf(i) > 1 ? `${money(i.unit_cents)} per test<br>${money(i.unit_cents * KIT_BOX)} per box of ${KIT_BOX}` : `${money(i.unit_cents)}${i.billing === "monthly" ? "/mo" : ""}`}</td><td class="num">${money(lineCents(i))}${i.billing === "monthly" ? "/mo" : ""}</td></tr>`).join("")}</tbody></table>`;
}
function invoicedTable(items: QuoteItem[]) {
  const rows = items.filter((i) => i.billing === "invoiced");
  if (!rows.length) return `<p class="muted">None included.</p>`;
  return `<table><thead><tr><th>Service</th><th class="num">Price</th></tr></thead><tbody>${rows.map((i) =>
    `<tr><td><strong>${esc(i.name)}</strong>${i.description ? `<br><span class="muted">${esc(i.description)}</span>` : ""}</td><td class="num">${money(i.unit_cents)}${i.unit ? ` per ${esc(i.unit.replace(/^per\s+/i, ""))}` : ""}</td></tr>`).join("")}</tbody></table>`;
}

// Quote sections, in order. Software and set-up are monthly recurring (MRC); hardware is non-recurring (NRC).
export const QUOTE_SECTIONS = [
  { key: "mrc", title: "Set-up and MRC: Monthly Recurring Fees" },
  { key: "nrc", title: "Hardware and NRC" },
  { key: "urine", title: "Rapid Urine Tests (Bundled with Confirmation and MRO)" },
  { key: "oral", title: "Rapid Oral Fluid Tests (Bundled with Confirmation and MRO)" },
  { key: "lab", title: "Laboratory and MRO Services" },
] as const;
export type QuoteSection = (typeof QUOTE_SECTIONS)[number]["key"];
export function sectionOf(i: { category?: string | null; billing: string; sku?: string | null; name: string }): QuoteSection {
  if (i.billing === "invoiced" || i.category === "lab-mro" || i.category === "other-services") return "lab";
  if (i.category === "rapid-kits") return /^UA/i.test(i.sku || "") || /urine|cup/i.test(i.name) ? "urine" : "oral";
  if (i.category === "saas" || i.category === "services" || i.billing === "monthly") return "mrc";
  return "nrc";
}
// Drug abbreviations for a line: the price list's own list, or the kit's panel from the product data.
export function drugsFor(i: { drugs?: string | null; sku?: string | null; category?: string | null }) {
  if (i.drugs && i.drugs.trim()) return i.drugs.trim();
  if (i.category !== "rapid-kits" || !i.sku) return "";
  const k = kits.find((x) => x.code.toLowerCase() === String(i.sku).toLowerCase());
  return k ? k.drugs.map((d) => d.code).join(", ") : "";
}
// Placeholder descriptions like "Contact Labb sales for pricing" aren't shown once a line has a price.
export const shownDescription = (i: { description: string | null; unit_cents: number }) => (i.description && !(i.unit_cents > 0 && /contact labb sales/i.test(i.description)) ? i.description : "");
// Detailed table with the same columns as the Labb Station proposal (class="price", section rows by category).
function priceTable(items: QuoteItem[], empty: string) {
  if (!items.length) return `<!--empty-section--><p class="muted note">${esc(empty)}</p>`;
  let last = "";
  const single = new Set(items.map((i) => sectionOf(i))).size === 1; // the card title already names the section
  const rows = items.map((i) => {
    const sect = QUOTE_SECTIONS.find((x) => x.key === sectionOf(i))!.title;
    const head = !single && sect !== last ? `<tr class="sect"><td colspan="5">${esc((last = sect))}</td></tr>` : "";
    const unit = i.unit ? i.unit.replace(/^per\s+/i, "") : "";
    const box = packOf(i) > 1;
    const billing = box ? `One time, per box of ${KIT_BOX}` : i.billing === "monthly" ? `Monthly${unit ? `, per ${esc(unit)}` : ""}` : i.billing === "invoiced" ? `Per ${esc(unit || "test")}, billed as used` : `One time${unit ? `, per ${esc(unit)}` : ""}`;
    return `${head}<tr><td><span class="sku">${esc(i.name)}</span>${shownDescription(i) ? `<br><span class="desc">${esc(shownDescription(i))}</span>` : ""}${drugsFor(i) ? `<br><span class="desc" style="font-size:6.4pt;letter-spacing:.2pt">${esc(drugsFor(i))}</span>` : ""}</td><td>${billing}</td>
      <td class="num">${i.billing === "invoiced" ? "" : i.qty ? `${i.qty.toLocaleString()}${box ? (i.qty === 1 ? " box" : " boxes") : ""}` : i.billing === "monthly" ? "Not included" : "Optional"}</td><td class="num">${box && i.unit_cents ? `${money(i.unit_cents * KIT_BOX)} per box<br><span class="desc">${money(i.unit_cents)} per test</span>` : i.unit_cents ? `${money(i.unit_cents)}${i.billing === "monthly" ? "/mo" : ""}` : i.billing === "invoiced" ? "Contact Labb sales" : "Included"}</td>
      <td class="num">${i.billing === "invoiced" ? "As used" : !i.qty ? "" : i.unit_cents ? `${money(lineCents(i))}${i.billing === "monthly" ? "/mo" : ""}` : "Included"}</td></tr>`;
  }).join("");
  return `<table class="price"><thead><tr><th style="width:40%">Item</th><th>Billing</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>`;
}
// Billing record the client completes before signing.
export type Address = { address1: string; address2?: string; city: string; state: string; zip: string; attn?: string };
export type Billing = { email: string; phone: string; bill: Address; ship?: Address | null };
const STATE_RE = /^[A-Z]{2}$/;
function addressFrom(fd: FormData, p: "b" | "s"): Address | null {
  const g = (k: string, n = 160) => String(fd.get(`${p}_${k}`) ?? "").trim().slice(0, n);
  const a: Address = { address1: g("address1"), address2: g("address2") || undefined, city: g("city", 100), state: g("state", 2).toUpperCase(), zip: g("zip", 10) };
  if (p === "s") a.attn = String(fd.get("s_attn") ?? "").trim().slice(0, 120) || undefined;
  if (a.address1.length < 3 || a.city.length < 2 || !STATE_RE.test(a.state) || !/^\d{5}(-?\d{4})?$/.test(a.zip)) return null;
  return a;
}
// Returns the billing record, or null when anything required is missing or malformed.
export function billingFrom(fd: FormData): Billing | null {
  const email = String(fd.get("b_email") ?? "").trim().toLowerCase().slice(0, 160);
  const phone = String(fd.get("b_phone") ?? "").trim().slice(0, 30);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.replace(/\D/g, "").length < 10) return null;
  const bill = addressFrom(fd, "b");
  if (!bill) return null;
  let ship: Address | null = null;
  if (fd.get("ship_diff") === "1") { ship = addressFrom(fd, "s"); if (!ship) return null; }
  return { email, phone, bill, ship };
}
export function addressLines(a: Address) {
  return [a.attn, a.address1, a.address2, `${a.city}, ${a.state} ${a.zip}`].filter(Boolean) as string[];
}
export function billingHtml(b: Billing) {
  const block = (t: string, a: Address) => `<p style="margin:6px 0"><strong>${t}</strong><br>${addressLines(a).map(esc).join("<br>")}</p>`;
  return `<p style="margin:6px 0"><strong>Billing contact</strong><br>${esc(b.email)}<br>${esc(b.phone)}</p>${block("Bill to", b.bill)}${block("Ship to", b.ship || b.bill)}`;
}

const fmtSigned = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
function signature(q: SalesQuote, agreement: boolean) {
  if (!q.signed_at) return `<div class="esig"><div class="pending">${agreement ? "Signed electronically when the client accepts this quote on labb.com." : "Sign electronically on labb.com, below this quote, to accept."}</div></div>`;
  const img = q.signature_png && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(q.signature_png) ? `<img src="${q.signature_png}" alt="Signature">` : "";
  const b = q.billing;
  const bill = b ? `<div class="who" style="margin-top:4pt;font-size:8pt">Bill to: ${addressLines(b.bill).map(esc).join(", ")}. ${esc(b.email)}, ${esc(b.phone)}${b.ship ? `<br>Ship to: ${addressLines(b.ship).map(esc).join(", ")}` : ""}</div>` : "";
  return `<div class="esig">${img}<div class="who"><strong>${esc(q.signed_name || "")}</strong>${q.signed_title ? `, ${esc(q.signed_title)}` : ""}<br>Signed electronically ${fmtSigned(q.signed_at)}</div>${bill}</div>`;
}

export const clientSignatureBlock = (q: SalesQuote) => signature(q, true);
export const counterSignatureBlock = (q: SalesQuote) => counterBlock(q);

// The countersignature: the rep's saved signature, printed once the client has signed.
function counterBlock(q: SalesQuote) {
  if (!q.countersigned_at) return `<div class="esig"><div class="pending">Countersigned when the client accepts.</div></div>`;
  const img = q.countersign_png && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(q.countersign_png) ? `<img src="${q.countersign_png}" alt="Countersignature">` : "";
  return `<div class="esig">${img}<div class="who"><strong>${esc(q.countersign_name || "")}</strong>${q.countersign_title ? `, ${esc(q.countersign_title)}` : ""}<br>Signed electronically ${fmtSigned(q.countersigned_at)}</div></div>`;
}
// The template's Labb signature column (a blank line, a fixed name, a date line) becomes the countersignature once it exists.
function fillLabbSignature(html: string, q: SalesQuote) {
  if (!q.countersigned_at) return html;
  const who = `${esc(q.countersign_name || "")}${q.countersign_title ? `<br>${esc(q.countersign_title)}` : ""}${q.member_id ? "<br>Labb Authorized Channel Partner" : ""}`;
  return html.replace(/<b>LABB<\/b>\s*<div class="line"><\/div>\s*<div class="cap">Authorized Signature<\/div>\s*<div style="margin-top:4pt">[\s\S]*?<\/div>\s*<div class="line" style="height:16pt"><\/div>/,
    `<b>LABB</b><div class="esig" style="border-bottom:0.75pt solid #404951">${q.countersign_png && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(q.countersign_png) ? `<img src="${q.countersign_png}" alt="Countersignature">` : ""}</div><div class="cap">Authorized Signature, signed electronically</div><div style="margin-top:4pt">${who}</div><div style="height:16pt;border-bottom:0.75pt solid #404951;padding-top:4pt">${fmtSigned(q.countersigned_at)}</div>`);
}

// Countersign a quote the client just signed, with the rep's saved signature. Labb quotes whose rep has none use the
// superadmin's. Returns false when there's no signature to use (the rep is asked to add one).
export async function countersign(quoteId: string) {
  const db = sql();
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where id = ${quoteId}`;
  if (!q || !q.signed_at || q.countersigned_at) return !!q?.countersigned_at;
  type Sig = { id: string; name: string; email: string; signature_png: string | null; signature_name: string | null; signature_title: string | null };
  const [rep] = q.rep_id ? await db<Sig[]>`select id, name, email, signature_png, signature_name, signature_title from members where id = ${q.rep_id}` : [];
  let s: Sig | undefined = rep?.signature_png ? rep : undefined;
  if (!s && !q.member_id) [s] = await db<Sig[]>`select id, name, email, signature_png, signature_name, signature_title from members where superadmin and signature_png is not null order by created_at limit 1`;
  if (!s?.signature_png) {
    if (rep) await sendMail(rep.email, `Add your signature: quote ${quoteNumber(q)} was signed`,
      emailLayout("Your countersignature is needed", `<p>${esc(q.signed_name || "Your client")} signed quote ${quoteNumber(q)} (${esc(q.title)}). The agreement is waiting for your countersignature because you haven't saved a signature yet.</p><p>Save one once and every agreement after this is countersigned automatically. Saving it now also countersigns this one.</p>`,
        { href: absoluteUrl(q.member_id ? "/members/account#signature" : "/admin/signature"), label: "Add my signature" }),
      `Quote ${quoteNumber(q)} was signed and needs your countersignature. Add your signature: ${absoluteUrl(q.member_id ? "/members/account#signature" : "/admin/signature")}`).catch(() => {});
    return false;
  }
  await db`update sales_quotes set countersigned_at = now(), countersign_png = ${s.signature_png}, countersign_name = ${s.signature_name || s.name},
    countersign_title = ${s.signature_title}, countersign_by = ${s.id}, updated_at = now() where id = ${q.id} and countersigned_at is null`;
  await logLeadEvent(q.lead_id, "quote", `Agreement for quote ${quoteNumber(q)} countersigned by ${s.signature_name || s.name}`, null);
  return true;
}
// After someone saves a signature: countersign their signed quotes that were waiting.
export async function countersignWaiting(memberId: string) {
  const rows = await sql()<{ id: string }[]>`select id::text from sales_quotes where rep_id = ${memberId} and signed_at is not null and countersigned_at is null`;
  for (const r of rows) await countersign(r.id);
  return rows.length;
}

// CPP member quotes: Labb's logo stays primary; the member's logo (dark grey) and "Labb Authorized Channel Partner" sit beside it.
const LABB_LOGO = '<img src="/quote-assets/b089670f3facbe293fa1.png"';
function partnerBrand(html: string, rep: NonNullable<Rep>) {
  const mark = (h: string) => rep.logo_png && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(rep.logo_png)
    ? `<img src="${rep.logo_png}" alt="${esc(rep.clinic || rep.name)}" style="max-height:${h};max-width:2.4in;display:block">`
    : `<span style="font-weight:700;font-size:${h === "0.6in" ? "15pt" : "10pt"};color:#404951;line-height:1.1">${esc(rep.clinic || rep.name)}</span>`;
  const block = (h: string, gap: string) => `<div class="cpp-brand" style="display:inline-flex;align-items:center;gap:${gap};margin-left:${gap};padding-left:${gap};border-left:1pt solid #c8d3d3;vertical-align:middle">
    <div>${mark(h)}<div style="font-size:6pt;letter-spacing:1pt;text-transform:uppercase;color:#CF743C;font-weight:600;margin-top:3pt;white-space:nowrap">Labb Authorized Channel Partner</div></div></div>`;
  let out = html;
  let hit = false;
  // Cover and divider logos: wrap Labb's logo so the partner sits to its right.
  out = out.replace(/(<img src="\/quote-assets\/b089670f3facbe293fa1\.png"[^>]*class="(?:cover-logo|dlogo)"[^>]*>)/g, (m0) => { hit = true; return `<div style="display:flex;align-items:center">${m0}${block("0.6in", "0.25in")}</div>`; });
  // Page headers (smaller Labb logo).
  out = out.replace(/(<div class="header">\s*<img src="\/quote-assets\/b089670f3facbe293fa1\.png"[^>]*>)/g, (m0) => { hit = true; return m0.replace(/(<img[^>]*>)$/, `<div style="display:flex;align-items:center">$1${block("0.38in", "10pt")}</div>`); });
  out = out.replace(/>Labb contact</g, ">Your contact<").replace(/>Prepared by</g, ">Prepared by<");
  if (!hit) out = out.replace(/<body([^>]*)>/i, `<body$1><div style="display:flex;align-items:center;padding:12pt 0">${LABB_LOGO} style="height:0.5in" alt="Labb">${block("0.5in", "12pt")}</div>`);
  return out;
}

// Clinics, collection sites and TPAs: Labb's job is to help them grow. Shown in About Labb on their quotes only.
export function growthNote(segment: string, kind?: string) {
  const who = segment === "tpa" ? "TPAs" : segment === "collection-site" || (!segment && kind === "clinic") || (segment === "other" && kind === "clinic") ? "clinics and collection sites" : "";
  if (!who) return "";
  return `<p style="margin:5pt 0 0"><b>Built to help ${who} grow.</b> Labb gives you more to sell and more ways to win clients: rapid testing read by Labb Station, electronic chain of custody, laboratory testing and MRO review, and LabbHR software you can put in front of your employer clients, all from one partner. Your logo goes on every result form and on a client login page, so each report your clients receive builds your brand, not ours. Through the Labb Channel Partner Program, member clinics also get access to employer leads in their area.</p>`;
}

// "Drug testing technology built for ___": the client's kind of organization, from the lead's segment or the quote kind.
export function clientTypePhrase(segment: string, kind?: string) {
  const bySeg: Record<string, string> = {
    employer: "employers", "collection-site": "clinics and collection sites", tpa: "third party administrators", laboratory: "laboratories",
    treatment: "treatment and recovery programs", corrections: "corrections and community supervision agencies", "drug-testing-business": "drug testing businesses",
  };
  return bySeg[segment] || (kind === "employer" ? "employers" : kind === "clinic" ? "clinics and collection sites" : "organizations like yours");
}

// Under the Set-up and MRC table: the SaaS billing term chosen, or the choice on offer.
function termNote(q: SalesQuote, lead: LeadRow, t: ReturnType<typeof totals>) {
  if (!t.monthly) return "";
  if (t.term.months > 1) return `<p class="note" style="margin-top:5pt"><b>Software billed ${t.term.value}:</b> ${money(t.saas)} per ${t.term.period} (${Math.round(t.term.discount * 100)}% off ${money(t.monthly)}/mo, a saving of ${money(t.saving)} each ${t.term.period}).</p>`;
  return termChoice(q, lead) ? `<p class="note" style="margin-top:5pt">Software bills monthly. Choose quarterly billing for 5% off or yearly billing for 15% off when you accept this quote.</p>` : "";
}


// ---- Product modules ----
// One compact page per kit series on the quote (UA cups, OR swabs, OraFlo): a one line intro, a table of the kits
// with this quote's prices, how the test runs in three steps, and the procedure card as a thumbnail.
// Filled into {{product_modules}}; nothing shows when the quote has no kits.
type SeriesInfo = { title: string; intro: string; includes: string; steps: string[]; cards: { src: string; alt: string }[] };
const SERIES_INFO: Record<Kit["series"], SeriesInfo> = {
  "UA Series": {
    title: "UA Series eTest Cups",
    intro: "Rapid urine test cups read by Labb Station.",
    includes: "Rapid test, lab confirmation and MRO review. Sold 25 per box.",
    steps: ["Collect the specimen in the cup and cap it.", "Read the cup with Labb Station.", "Send any non-negative result to the lab from the app with Send to Lab."],
    cards: [{ src: "/quote-assets/69a15387104efe7d1d8e.png", alt: "UA Series eTest Cup procedure card" }],
  },
  "OR Series": {
    title: "OR Series eTest Swabs",
    intro: "Rapid oral fluid tests with observed collection, read by Labb Station.",
    includes: "Rapid test, lab confirmation and MRO review. Sold 25 per box.",
    steps: ["Swab the mouth for 2 to 3 minutes until the sponge is saturated.", "Cap the collector and read it with Labb Station at 3 to 10 minutes.", "Send any non-negative result to the lab from the app with Send to Lab."],
    cards: [{ src: "/kits/or-06a/or-06a-etest-swab-oral-fluid-drug-test-procedure-card.webp", alt: "OR Series eTest Swab procedure card" }],
  },
  "ORF Series": {
    title: "OraFlo with True Privacy",
    intro: "Oral fluid test with drug names masked on the device and decoded privately by Labb Station.",
    includes: "Rapid test, lab confirmation and MRO review. Alcohol is tested separately. Sold 25 per box.",
    steps: ["Label the kit, swab, check the volume, then insert, press and slide.", "Read and scan with Labb Station.", "For a non-negative screen, collect a Quantisal sample, seal the vial and send it to the lab."],
    cards: [
      { src: "/kits/orf-31c/oraflo-orf-31c-procedure-card-screen.webp", alt: "OraFlo procedure card, side 1: screen" },
      { src: "/kits/orf-31c/oraflo-orf-31c-procedure-card-confirm.webp", alt: "OraFlo procedure card, side 2: confirm" },
    ],
  },
};
const SERIES_ORDER: Kit["series"][] = ["UA Series", "OR Series", "ORF Series"];
export function productModules(items: QuoteItem[]) {
  const groups = new Map<Kit["series"], { kit: Kit; item: QuoteItem }[]>();
  for (const i of items) {
    if (i.excluded || i.category !== "rapid-kits") continue;
    const kit = kitFor(i.sku) ?? kitFor(i.name);
    if (!kit) continue;
    const g = groups.get(kit.series) ?? [];
    if (!g.some((x) => x.kit.slug === kit.slug)) g.push({ kit, item: i });
    groups.set(kit.series, g);
  }
  const pages: string[] = [];
  for (const series of SERIES_ORDER) {
    const g = groups.get(series);
    if (!g?.length) continue;
    const info = SERIES_INFO[series];
    const rows = g.map(({ kit, item }) => `<tr><td><span class="sku">${esc(kit.code)}</span> ${kit.drugCount} panel ${esc(kit.specimen.toLowerCase())}<div class="desc">${esc(kit.drugs.map((d) => d.code).join(", "))}</div></td><td class="num">${item.unit_cents > 0 ? money(item.unit_cents) : "Contact Labb"}</td><td class="num">${item.unit_cents > 0 ? money(item.unit_cents * KIT_BOX) : ""}</td></tr>`).join("");
    const cards = info.cards.map((c) => `<img src="${c.src}" alt="${esc(c.alt)}" style="width:100%;display:block;border:0.5pt solid #e2e7e7;border-radius:3pt;margin-bottom:5pt">`).join("");
    pages.push(`<section class="page">
<div class="card">
  <div class="micro">Products in this quote</div>
  <h2>${esc(info.title)}</h2>
  <p style="margin:0 0 8pt">${esc(info.intro)}</p>
  <table class="price"><thead><tr><th>Kit and drugs</th><th class="num">Per test</th><th class="num">Per box</th></tr></thead><tbody>${rows}</tbody></table>
  <p style="margin:6pt 0 0;font-size:7.6pt;color:#6a747c">Includes: ${esc(info.includes)}</p>
</div>
<div class="card plain" style="display:grid;grid-template-columns:1fr 42%;gap:14pt;align-items:start">
  <div>
    <div class="micro">How it runs</div>
    <ol style="margin:4pt 0 0;padding-left:14pt;font-size:8.6pt;line-height:1.45">${info.steps.map((t) => `<li style="margin-bottom:4pt">${esc(t)}</li>`).join("")}</ol>
  </div>
  <div><div class="micro">Procedure card</div>${cards}</div>
</div>
</section>`);
  }
  return pages.join("\n");
}

// The quote as the lead sees it: the template with placeholders filled in.
export function renderQuote(q: SalesQuote, allItems: QuoteItem[], lead: LeadRow, rep: Rep, contracts: QuoteContract[] = []) {
  // New quotes use the built-in design; quotes made before it keep their template HTML.
  if (q.design === "v2") return renderQuoteV2(q, allItems, lead, rep, contracts);
  const items = allItems.filter((i) => !i.excluded);
  const t = totals(items, q.saas_term, shipRate(q));
  const vals: Record<string, string> = {
    "{{client_name}}": esc(leadName(lead)), "{{client_company}}": esc(lead.company || leadName(lead)), "{{client_email}}": esc(lead.email),
    "{{client_location}}": esc([lead.city, lead.state].filter(Boolean).join(", ")), "{{quote_title}}": esc(q.title), "{{quote_number}}": quoteNumber(q),
    "{{quote_date}}": fmtDay(q.sent_at || q.created_at), "{{expires_on}}": fmtDay(q.expires_on), "{{rep_name}}": esc(rep?.name || "The Labb team"),
    "{{client_type}}": esc(clientTypePhrase(String(lead.segment || ""), q.kind)),
    "{{growth_note}}": growthNote(String(lead.segment || ""), q.kind),
    "{{partner_company}}": esc(q.member_id ? rep?.clinic || rep?.name || "" : ""), "{{rep_email}}": esc(rep?.email || "info@labb.com"), "{{rep_phone}}": esc(rep?.phone || "(877) 868-9967"),
    "{{items_table}}": itemsTable(items), "{{invoiced_table}}": invoicedTable(items),
    "{{one_time_total}}": money(t.once), "{{shipping_total}}": t.shipping ? `${money(t.shipping)} <span class="desc">(${t.boxes} ${t.boxes === 1 ? "box" : "boxes"} at ${money(shipRate(q))})</span>` : t.boxes ? "Included" : "None", "{{monthly_total}}": money(t.monthly), "{{due_today}}": money(t.dueToday),
    "{{client_phone}}": esc(lead.phone || ""),
    "{{locations}}": String(items.filter((i) => i.billing === "monthly" && i.qty > 0).reduce((m, i) => Math.max(m, i.qty), 0) || ""),
    "{{price_table}}": priceTable(items.filter((i) => i.billing !== "invoiced"), "No items yet."),
    "{{price_table_software}}": priceTable(items.filter((i) => i.billing !== "invoiced" && i.category !== "rapid-kits"), "No software or hardware in this quote."),
    "{{price_table_kits}}": priceTable(items.filter((i) => i.billing !== "invoiced" && i.category === "rapid-kits"), "No rapid tests in this quote yet."),
    "{{price_table_mrc}}": priceTable(items.filter((i) => sectionOf(i) === "mrc"), "No set-up or monthly fees in this quote.") + termNote(q, lead, t),
    "{{price_table_nrc}}": priceTable(items.filter((i) => sectionOf(i) === "nrc"), "No hardware in this quote."),
    "{{price_table_urine}}": priceTable(items.filter((i) => sectionOf(i) === "urine"), "No rapid urine tests in this quote."),
    "{{price_table_oral}}": priceTable(items.filter((i) => sectionOf(i) === "oral"), "No rapid oral fluid tests in this quote."),
    "{{lab_table}}": priceTable(items.filter((i) => i.billing === "invoiced"), "No lab services in this quote."),
    "{{signature_block}}": signature(q, false), "{{client_signature}}": signature(q, true), "{{labb_signature}}": counterBlock(q),
    "{{effective_date}}": q.signed_at ? fmtSigned(q.signed_at) : "Date of acceptance",
  };
  // Client type check boxes in the template (Workplace, Clinic, Forensic, Treatment), from the lead's segment or the quote kind.
  const seg = String(lead.segment || "");
  const type = ({ employer: "Workplace", tpa: "Workplace", laboratory: "Workplace", "drug-testing-business": "Workplace", "collection-site": "Clinic", corrections: "Forensic", treatment: "Treatment" } as Record<string, string>)[seg]
    || (q.kind === "employer" ? "Workplace" : q.kind === "clinic" ? "Clinic" : "");
  let out = cleanHtml(q.html);
  // Shipping on test kits: fill the template's "Added at checkout" row, or add a row after the one-time total.
  if (shipRate(q)) out = out.replace(/(<td>\s*Shipping\s*<\/td>\s*<td class="num">)\s*Added at checkout\s*(<\/td>)/i, "$1{{shipping_total}}$2");
  if (shipRate(q)) out = out.replace("Shipping and applicable taxes are shown separately.", "Shipping is $14.76 per box of 25 test kits and is included in the total. Applicable taxes are added at checkout.");
  if (shipRate(q) && !out.includes("{{shipping_total}}")) out = out.replace(/(<tr[^>]*>(?:(?!<\/tr>)[\s\S])*?\{\{\s*one_time_total\s*\}\}[\s\S]*?<\/tr>)/, `$1\n    <tr><td>Shipping</td><td class="num">{{shipping_total}}</td></tr>`);
  if (t.term.months > 1 && t.monthly) out = out.replace("(includes the first month of software)", `(includes the first ${t.term.period} of software, billed ${t.term.value}, ${Math.round(t.term.discount * 100)}% off)`);
  // Product modules are whole pages: the page holding the placeholder is replaced by them (or removed when there are none).
  const modules = productModules(items);
  out = out.replace(/<section class="page">\s*(?:<!--[^>]*-->\s*)*\{\{\s*product_modules\s*\}\}\s*<\/section>/, modules);
  if (!modules) out = out.replace(/\s*<div><span>\d+<\/span>Products in this quote<\/div>/, "");
  out = out.replace(/\{\{\s*product_modules\s*\}\}/, modules);
  // Lead-to-client quotes: nothing is due at signing, so the due row and checkout wording change (contract O4).
  if (isNewFlowQuote(q)) out = newFlowCopy(out);
  out = out.replace(/\{\{\s*[a-z_]+\s*\}\}/g, (m) => vals[m.replace(/\s/g, "")] ?? m);
  // A pricing section with nothing in it disappears entirely: its card, and the pricing note under it.
  out = out.replace(/<div class="card pricecard">(?:(?!<div class="card pricecard">)[\s\S])*?<!--empty-section-->[\s\S]*?<\/div>(\s*<div class="banner">\s*<div class="micro">All-inclusive rapid test pricing<\/div>[\s\S]*?<\/div>)?/g, "");
  out = fillLabbSignature(out, q);
  if (q.member_id && rep) out = partnerBrand(out, rep);
  if (type) out = out.replace(new RegExp(`<span class="check"></span>(\\s*)${type}\\b`), `<span class="check" style="background:#CF743C;border-color:#CF743C;box-shadow:inset 0 0 0 1.5pt #fff"></span>$1<b>${type}</b>`);
  return out;
}

// ---- Data ----
export async function getQuote(id: string) {
  const db = sql();
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where id = ${/^\d+$/.test(id) ? id : "0"}`;
  if (!q) return null;
  const items = await db<QuoteItem[]>`select i.*, coalesce(i.category, p.category) as category, p.drugs from sales_quote_items i left join quote_price_items p on p.id = i.price_item_id where i.quote_id = ${q.id}
    order by coalesce(array_position(array['saas','services','readers','stands','rapid-kits','lab-mro'], coalesce(i.category, p.category)), 7), i.sort, i.id`;
  return { q, items };
}
export async function getQuoteByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(token)) return null;
  const db = sql();
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where token = ${token}`;
  if (!q) return null;
  const items = await db<QuoteItem[]>`select i.*, coalesce(i.category, p.category) as category, p.drugs from sales_quote_items i left join quote_price_items p on p.id = i.price_item_id where i.quote_id = ${q.id} and not i.excluded order by i.sort, i.id`;
  const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  const [rep] = q.rep_id ? await db<NonNullable<Rep>[]>`select name, email, phone, clinic, logo_png from members where id = ${q.rep_id}` : [];
  return lead ? { q, items, lead, rep: rep ?? null } : null;
}
export async function repFor(q: SalesQuote): Promise<Rep> {
  if (!q.rep_id) return null;
  const [r] = await sql()<NonNullable<Rep>[]>`select name, email, phone, clinic, logo_png from members where id = ${q.rep_id}`;
  return r ?? null;
}

export async function createQuote(lead: LeadRow, kind: QuoteKind, templateId: string | null, by: { id: string; name: string }, opts: { memberId?: string } = {}) {
  const db = sql();
  await ensureDefaultTemplate();
  // CPP members' quotes use the full Labb Station proposal, like Labb's own clinic quotes.
  const [byKind] = opts.memberId
    ? await db<{ id: string }[]>`select id::text from quote_templates where active and (name = 'Labb Station proposal and quote' or kind = ${kind}) order by (name = 'Labb Station proposal and quote') desc, updated_at desc limit 1`
    : await db<{ id: string }[]>`select id::text from quote_templates where active and kind = ${kind} order by updated_at desc limit 1`;
  const tid = templateId && /^\d+$/.test(templateId) ? templateId : byKind?.id ?? (await ensureDefaultTemplate());
  const [t] = await db<{ id: string; html: string }[]>`select id::text, html from quote_templates where id = ${tid}`;
  const html = t?.html || DEFAULT_TEMPLATE;
  const level = defaultLevel(kind);
  const title = kind === "clinic" ? `Labb Station quote for ${lead.company || leadName(lead)}` : kind === "employer" ? `LabbHR drug testing program for ${lead.company || leadName(lead)}` : `Labb quote for ${lead.company || leadName(lead)}`;
  const starters = await starterItems(kind);
  // Software: LabbHR for employer quotes, Labb Station otherwise (changeable in the builder). Wording follows the prospect type.
  const platform = kind === "employer" ? "hr" : "station";
  const prospect = opts.memberId && prospectFor(lead.segment, kind) === "clinic" ? "employer" : prospectFor(lead.segment, kind);
  const provider = opts.memberId ? await providerDefaults(opts.memberId) : null;
  return db.begin(async (tx) => {
    const [q] = await tx<{ id: string }[]>`insert into sales_quotes (lead_id, kind, title, template_id, html, price_level, rep_id, created_by, token, member_id, payment_mode, design, platform, prospect, provider)
      values (${lead.id}, ${kind}, ${title}, ${t?.id ?? null}, ${html}, ${level}, ${by.id}, ${by.id}, ${randomBytes(24).toString("base64url")}, ${opts.memberId ?? null}, ${opts.memberId ? "partner" : "labb-card"},
        'v2', ${platform}, ${prospect}, ${provider ? tx.json(provider as never) : null}) returning id::text`;
    for (const { p, sort } of starters) {
      await tx`insert into sales_quote_items (quote_id, price_item_id, name, sku, category, description, unit, unit_cents, qty, min_qty, adjustable, billing, sort, excluded)
        values (${q.id}, ${p.id}, ${p.name}, ${p.sku}, ${p.category}, ${p.description}, ${p.unit}, ${priceFor(p, level)}, ${p.category === "services" ? 1 : 0}, 0, ${p.category !== "lab-mro" && p.category !== "services"}, ${billingFor(p.category)}, ${sort}, ${!softwareFits(p, platform)})`;
    }
    return q.id;
  });
}

// Every active product on the quote price list is a line on every open quote, so the rep shows or hides it with Remove from quote.
// Drafts get missing products shown; quotes already sent get them hidden, so what the client sees doesn't change until the rep says so.
export async function syncCatalogLines(quoteId: string) {
  const db = sql();
  const [q] = await db<{ status: string; price_level: string; member_id: string | null; service_level: string; design: string; platform: string }[]>`select status, price_level, member_id, service_level, design, platform from sales_quotes where id = ${quoteId}`;
  if (!q || !["draft", "sent", "viewed"].includes(q.status)) return 0;
  const partner = q.member_id ? await partnerStartPrices(q.service_level === "sl3" ? "sl3" : "sl1") : null;
  const level: PriceLevel = q.price_level === "over100" ? "over100" : "under100";
  const have = await db<{ price_item_id: string | null; name: string; sku: string | null }[]>`select price_item_id::text, name, sku from sales_quote_items where quote_id = ${quoteId}`;
  const norm = (x: string | null | undefined) => (x || "").trim().toLowerCase();
  const list = await db<(PriceRow & { id: string })[]>`select * from quote_price_items where active order by sort, name`;
  const [{ n }] = await db<{ n: number }[]>`select coalesce(max(sort), 0)::int as n from sales_quote_items where quote_id = ${quoteId}`;
  let sort = n + 10, added = 0;
  for (const p of list) {
    if (have.some((i) => String(i.price_item_id ?? "") === String(p.id) || norm(i.name) === norm(p.name) || (!!p.sku && norm(i.sku) === norm(p.sku)))) continue;
    // Partner quotes start at the CPP MSRP (or $0, removed); Labb's own price list is never used for them.
    const cents = partner ? (p.category === "services" ? 0 : partner.get(String(p.id)) ?? 0) : priceFor(p, level);
    const hidden = q.status !== "draft" || (!!partner && p.category !== "services" && !cents) || (q.design === "v2" && !softwareFits(p, q.platform));
    await db`insert into sales_quote_items (quote_id, price_item_id, name, sku, category, description, unit, unit_cents, qty, min_qty, adjustable, billing, sort, excluded, msrp_cents)
      values (${quoteId}, ${p.id}, ${p.name}, ${p.sku}, ${p.category}, ${p.description}, ${p.unit}, ${cents}, ${p.category === "services" ? 1 : 0}, 0,
        ${billingFor(p.category) === "once" && cents > 0}, ${billingFor(p.category)}, ${sort}, ${hidden}, ${partner && cents ? cents : null})`;
    sort += 10; added++;
  }
  return added;
}

export async function snapshot(quoteId: string, by: string | null, prompt: string | null, summary: string | null) {
  const db = sql();
  const [q] = await db<{ html: string }[]>`select html from sales_quotes where id = ${quoteId}`;
  const items = await db`select price_item_id, name, sku, category, description, unit, unit_cents, qty, min_qty, adjustable, billing, sort, excluded, msrp_cents from sales_quote_items where quote_id = ${quoteId} order by sort, id`;
  await db`insert into sales_quote_versions (quote_id, html, items, prompt, summary, created_by) values (${quoteId}, ${q.html}, ${db.json(items as never)}, ${prompt}, ${summary}, ${by})`;
  // Keep only the 5 most recent versions of each quote.
  await db`delete from sales_quote_versions where quote_id = ${quoteId} and id not in (select id from sales_quote_versions where quote_id = ${quoteId} order by created_at desc, id desc limit 5)`;
}

export async function restoreVersion(quoteId: string, versionId: string) {
  const db = sql();
  const [v] = await db<{ html: string; items: Omit<QuoteItem, "id" | "quote_id">[] }[]>`select html, items from sales_quote_versions where id = ${versionId} and quote_id = ${quoteId}`;
  if (!v) return false;
  await db.begin(async (tx) => {
    await tx`update sales_quotes set html = ${v.html}, updated_at = now() where id = ${quoteId}`;
    await tx`delete from sales_quote_items where quote_id = ${quoteId}`;
    for (const i of v.items) {
      await tx`insert into sales_quote_items (quote_id, price_item_id, name, sku, category, description, unit, unit_cents, qty, min_qty, adjustable, billing, sort, excluded, msrp_cents)
        values (${quoteId}, ${i.price_item_id}, ${i.name}, ${i.sku}, ${i.category}, ${i.description}, ${i.unit}, ${i.unit_cents}, ${i.qty}, ${i.min_qty}, ${i.adjustable}, ${i.billing}, ${i.sort}, ${i.excluded ?? false}, ${i.msrp_cents ?? null})`;
    }
  });
  return true;
}

// ---- AI edits: the rep describes a change ("make the intro shorter", "drop kits to $4.25") ----
export const aiReady = () => !!process.env.ANTHROPIC_API_KEY;

export async function aiEdit(quoteId: string, prompt: string, by: { id: string; name: string }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("AI editing needs ANTHROPIC_API_KEY set in Render.");
  const data = await getQuote(quoteId);
  if (!data) throw new Error("Quote not found.");
  const { q } = data; const items = data.items.filter((x) => !x.excluded);
  const itemJson = items.map((i) => ({ id: i.id, name: i.name, sku: i.sku, description: i.description, unit: i.unit, price_dollars: i.unit_cents / 100, qty: i.qty, min_qty: i.min_qty, adjustable: i.adjustable, billing: i.billing }));
  const system = `You edit sales quotes for Labb (Ramsey Diagnostics Corporation d/b/a Labb), a drug testing software and supplies company.
You get the quote's HTML template and its line items as JSON, plus the sales rep's request. Make only the change requested.
Rules:
- Keep every {{placeholder}} exactly as written unless the rep asks to remove that section. Placeholders are filled in later.
- Do not add scripts, forms, iframes or external resources. Keep the existing styles and structure.
- Never use em dashes. Use the colors already in the template; never add blue.
- Change prices or quantities only when asked. Prices are in dollars. Never make up products.
- To remove a line item, list its id in remove_ids. To add one, put it in add_items (name, price_dollars, qty, billing: once, monthly or invoiced, unit, description).
- "billing": once is paid at acceptance; monthly is software billed monthly; invoiced is lab or MRO services billed later as used.
Reply with JSON only, no other text:
{"html": "<full updated HTML, or null if unchanged>", "items": [{"id": "...", "name"?: "...", "description"?: "...", "price_dollars"?: 0, "qty"?: 0, "min_qty"?: 0, "adjustable"?: true}], "remove_ids": [], "add_items": [], "summary": "one sentence describing what changed"}`;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.QUOTE_MODEL || process.env.ASK_MODEL || "claude-sonnet-5-5", max_tokens: 16000, system,
      messages: [{ role: "user", content: `Quote title: ${q.title}\n\nLine items:\n${JSON.stringify(itemJson)}\n\nTemplate HTML:\n${q.html}\n\nRep's request: ${prompt}` }],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const j = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`AI request failed: ${j.error?.message || res.status}`);
  const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) throw new Error("The AI reply couldn't be read. Try rewording the request.");
  type Out = { html?: string | null; items?: { id: string; name?: string; description?: string; price_dollars?: number; qty?: number; min_qty?: number; adjustable?: boolean }[]; remove_ids?: string[]; add_items?: { name: string; price_dollars: number; qty?: number; billing?: string; unit?: string; description?: string }[]; summary?: string };
  let out: Out;
  try { out = JSON.parse(m[0]); } catch { throw new Error("The AI reply couldn't be read. Try rewording the request."); }

  await snapshot(quoteId, by.id, null, "Before AI edit");
  const db = sql();
  const cents = (d: unknown) => (typeof d === "number" && Number.isFinite(d) && d >= 0 && d < 10_000_000 ? Math.round(d * 100) : null);
  const int = (n: unknown) => (typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 1_000_000 ? n : null);
  await db.begin(async (tx) => {
    if (q.design !== "v2" && out.html && typeof out.html === "string" && out.html.length > 50) await tx`update sales_quotes set html = ${cleanHtml(out.html)} where id = ${quoteId}`;
    for (const u of out.items || []) {
      const cur = items.find((i) => String(i.id) === String(u.id));
      if (!cur) continue;
      await tx`update sales_quote_items set name = ${(u.name || cur.name).slice(0, 200)}, description = ${u.description !== undefined ? (u.description || null) : cur.description},
        unit_cents = ${cents(u.price_dollars) ?? cur.unit_cents}, qty = ${int(u.qty) ?? cur.qty}, min_qty = ${int(u.min_qty) ?? cur.min_qty},
        adjustable = ${typeof u.adjustable === "boolean" ? u.adjustable : cur.adjustable} where id = ${cur.id}`;
    }
    const rm = (out.remove_ids || []).map(String).filter((x) => items.some((i) => String(i.id) === x));
    if (rm.length) await tx`delete from sales_quote_items where quote_id = ${quoteId} and id = any(${rm}::bigint[])`;
    let sort = Math.max(0, ...items.map((i) => i.sort)) + 10;
    for (const a of (out.add_items || []).slice(0, 20)) {
      if (!a.name || cents(a.price_dollars) === null) continue;
      const billing = a.billing === "monthly" || a.billing === "invoiced" ? a.billing : "once";
      await tx`insert into sales_quote_items (quote_id, name, description, unit, unit_cents, qty, billing, adjustable, sort)
        values (${quoteId}, ${a.name.slice(0, 200)}, ${a.description || null}, ${a.unit || null}, ${cents(a.price_dollars)}, ${int(a.qty) ?? 1}, ${billing}, ${billing !== "invoiced"}, ${(sort += 10)})`;
    }
    await tx`update sales_quotes set updated_at = now() where id = ${quoteId}`;
  });
  const summary = (out.summary || "Quote updated.").slice(0, 400);
  await snapshot(quoteId, by.id, prompt.slice(0, 2000), summary);
  await logLeadEvent(q.lead_id, "quote", `AI edit on quote ${quoteNumber(q)}: ${summary}`, by);
  return summary;
}

// ---- Sending, opening, signing ----
// The email that goes with the quote link: the default wording, which the rep can edit before sending.
export async function quoteEmailDraft(quoteId: string) {
  const data = await getQuote(quoteId);
  if (!data) return null;
  const { q, items } = data;
  const [lead] = await sql()<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  if (!lead) return null;
  const rep = (await repFor(q)) ?? { name: "The Labb team", email: "info@labb.com", phone: null, clinic: null };
  const t = totals(items, q.saas_term, shipRate(q));
  const from = q.member_id ? rep.clinic || rep.name : "Labb";
  const expires = q.status === "draft" && !q.expires_manual ? new Date(Date.now() + 30 * 86400000) : new Date(q.expires_on);
  const subject = q.member_id ? `Your quote from ${from}: ${q.title}` : `Your Labb quote: ${q.title}`;
  const message = [
    `Hi ${lead.first_name || "there"},`,
    `${rep.name} has prepared your quote: ${q.title} (${quoteNumber(q)}).`,
    ...(growthNote(String(lead.segment || ""), q.kind) ? [`Labb is built to help ${lead.segment === "tpa" ? "TPAs" : "clinics and collection sites"} grow: more services to offer from one platform, your logo on every result form, and a branded login for your clients.`] : []),
    // New-flow quotes (contract O4) charge nothing at signing, so they never say "Due at acceptance".
    isNewFlowQuote(q)
      ? `Open it to review the details. You can change the number of test kits, readers and other items before you accept, then sign online. ${NEW_FLOW_BILLING_NOTE} Lab services are billed later, only as used.`
      : `Open it to review the details. You can change the number of test kits, readers and other items before you accept, then sign and complete your order online. Due at acceptance: ${money(t.dueToday)}${t.monthly ? ", including the first month of software" : ""}. Lab services are billed later, only as used.`,
    ...(q.member_id ? [`${from} is a Labb Authorized Channel Partner.${rep.phone ? ` Reach ${rep.name} at ${rep.phone}.` : ""}`] : []),
    `This quote is valid until ${fmtDay(expires)}. Questions? Just reply to this email.`,
    `${rep.name}\n${from}`,
  ].join("\n\n");
  return { to: lead.email, subject, message, from };
}
const paragraphs = (text: string) => text.trim().split(/\n\s*\n/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("\n");

export async function sendQuote(quoteId: string, by: { id: string; name: string }, custom?: { subject?: string; message?: string }) {
  const data = await getQuote(quoteId);
  if (!data) throw new Error("Quote not found.");
  const { q, items } = data;
  const db = sql();
  const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  if (!lead) throw new Error("Lead not found.");
  if (!items.some((i) => i.qty > 0 || i.billing === "invoiced")) throw new Error("Add at least one item with a quantity before sending.");
  const rep = (await repFor(q)) ?? { name: by.name, email: "info@labb.com", phone: null };
  const draft = await quoteEmailDraft(quoteId);
  // First send: valid for 30 days from today, unless the rep set the date by hand.
  if (q.status === "draft" && !q.expires_manual) {
    const [r] = await db<{ expires_on: Date }[]>`update sales_quotes set expires_on = (now() at time zone 'America/New_York')::date + 30 where id = ${q.id} returning expires_on`;
    if (r) q.expires_on = r.expires_on;
  }
  const url = quoteUrl(q.token);
  const t = totals(items, q.saas_term, shipRate(q));
  const from = draft?.from || "Labb";
  const subject = (custom?.subject || "").trim().slice(0, 200) || draft?.subject || `Your Labb quote: ${q.title}`;
  const message = (custom?.message || "").trim().slice(0, 5000) || draft?.message || "";
  const html = emailLayout(`Your quote from ${from}`, paragraphs(message), { href: url, label: "Open your quote" });
  const text = `${message}\n\nOpen your quote: ${url}`;
  const sent = await sendMail(lead.email, subject, html, text, { replyTo: rep.email, track: { sales_quote: String(q.id) } });
  if (!sent) throw new Error("The email didn't send. Check the email settings.");
  await db`update sales_quotes set status = case when status = 'draft' then 'sent' else status end, sent_at = coalesce(sent_at, now()), approved_by = ${by.id}, updated_at = now() where id = ${q.id}`;
  // Sending a quote moves the lead to Quote sent (a won lead or an existing client keeps its status).
  await db`update leads set status = 'quote-sent', updated_at = now() where id = ${q.lead_id} and status not in ('won', 'existing-client', 'quote-sent')`;
  await snapshot(String(q.id), by.id, null, "Approved and sent");
  await logLeadEvent(q.lead_id, "quote", `Quote ${quoteNumber(q)} approved and emailed to ${lead.email} (${isNewFlowQuote(q) ? "nothing is charged today; card on file billed from the start date" : `due at acceptance ${money(t.dueToday)}`})`, by);
  return lead.email;
}

// The lead opened the quote: count it and tell the rep (at most once an hour).
export async function recordOpen(q: SalesQuote, lead: LeadRow) {
  const db = sql();
  const [r] = await db<{ notify: boolean }[]>`update sales_quotes set open_count = open_count + 1, first_opened_at = coalesce(first_opened_at, now()),
      status = case when status = 'sent' then 'viewed' else status end, updated_at = now(), last_opened_at = now()
    where id = ${q.id} returning (${q.last_opened_at}::timestamptz is null or ${q.last_opened_at}::timestamptz < now() - interval '1 hour') as notify`;
  if (!q.first_opened_at) await logLeadEvent(q.lead_id, "quote", `Opened quote ${quoteNumber(q)}`, null);
  const rep = await repFor(q);
  if (r?.notify && rep) {
    await sendMail(rep.email, `${leadName(lead)} opened quote ${quoteNumber(q)}`,
      emailLayout("Your quote was opened", `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} just opened <strong>${esc(q.title)}</strong> (${quoteNumber(q)}).</p><p>Opened ${q.open_count + 1} ${q.open_count + 1 === 1 ? "time" : "times"} so far. A good moment to follow up: ${esc(lead.email)}${lead.phone ? ` · ${esc(lead.phone)}` : ""}.</p>`,
        { href: absoluteUrl(quoteEditPath(q)), label: "Open the quote" }),
      `${leadName(lead)} opened quote ${quoteNumber(q)} (${q.title}). ${lead.email}${lead.phone ? ` ${lead.phone}` : ""}`, { replyTo: lead.email });
  }
}

export const signatureHash = (q: SalesQuote, items: QuoteItem[], contracts: SignedContract[] = []) =>
  createHash("sha256").update(JSON.stringify({ html: q.design === "v2" ? `v2:${q.platform}:${q.prospect}:${q.payment_mode}:${JSON.stringify(q.provider ?? null)}` : q.html, items: items.map((i) => [i.id, i.name, i.unit_cents, i.qty, i.billing]), id: q.id,
    ...(contracts.length ? { contracts: contracts.map((c) => [c.id, c.version, c.sha256]) } : {}) })).digest("hex");

export async function notifyRep(q: SalesQuote, lead: LeadRow, subject: string, body: string) {
  const rep = await repFor(q);
  const to = rep?.email || "info@labb.com";
  await sendMail(to, subject, emailLayout(subject, body, { href: absoluteUrl(quoteEditPath(q)), label: "Open the quote" }), body.replace(/<[^>]+>/g, ""), { replyTo: lead.email });
}

// ---- Lead actions ----
// Quantities the lead chose. Only adjustable, non-invoiced items change, never below the minimum.
export async function setQuantities(q: SalesQuote, items: QuoteItem[], qty: Record<string, number>, term?: string, lead?: LeadRow) {
  const db = sql();
  let changed = 0;
  if (term && isSaasTerm(term) && term !== (q.saas_term || "monthly") && termChoice(q, lead)) { await db`update sales_quotes set saas_term = ${term} where id = ${q.id}`; changed++; }
  for (const i of items) {
    if (!leadCanEdit(i) || !(String(i.id) in qty)) continue;
    const n = Math.max(i.min_qty, Math.min(100_000, Math.floor(Number(qty[String(i.id)]) || 0)));
    if (n !== i.qty) { await db`update sales_quote_items set qty = ${n} where id = ${i.id} and quote_id = ${q.id}`; changed++; }
  }
  if (changed) await db`update sales_quotes set updated_at = now() where id = ${q.id}`;
  return changed;
}

/**
 * Whether labb.com takes payment for this quote (Checkout, Pay now link, pay reminders, markPaid).
 * Lead-to-client quotes are never charged here: the card is saved and billing runs elsewhere. Quotes
 * signed before the flow column existed (null) are checkout quotes.
 */
export const isCheckoutFlow = (q: Pick<SalesQuote, "flow">) => q.flow !== "lead-to-client";

// Stripe Checkout for what's due at acceptance (one-time items plus the first month of software).
export async function quoteCheckout(q: SalesQuote, items: QuoteItem[], lead: LeadRow) {
  if (!isCheckoutFlow(q)) throw new Error("Not a checkout quote");
  const { stripe } = await import("@/lib/commerce");
  const term = termInfo(q.saas_term);
  const live = items.filter((i) => !i.excluded && i.billing !== "invoiced" && i.qty > 0 && i.unit_cents > 0);
  const saas = live.filter((i) => i.billing === "monthly");
  const desc = `Labb quote ${quoteNumber(q)}: ${q.title}`.slice(0, 500);
  const meta = { kind: "sales-quote", quoteId: String(q.id), leadId: String(q.lead_id) };
  const oneTime = live.filter((i) => i.billing !== "monthly").map((i) => ({
    quantity: i.qty,
    price_data: { currency: "usd", unit_amount: i.unit_cents * packOf(i), product_data: { name: `${i.name}${packOf(i) > 1 ? ` (box of ${KIT_BOX})` : ""}`.slice(0, 250), ...(i.sku ? { description: i.sku } : {}) } },
  }));
  const boxes = kitBoxes(live);
  if (boxes && shipRate(q)) oneTime.push({ quantity: boxes, price_data: { currency: "usd", unit_amount: shipRate(q), product_data: { name: `Shipping, per box of ${KIT_BOX} test kits` } } });
  const base = {
    customer_email: q.billing?.email || lead.email,
    automatic_tax: { enabled: process.env.STRIPE_AUTOMATIC_TAX === "true" },
    metadata: meta,
    success_url: absoluteUrl(`/quote/${q.token}?paid=1`),
    cancel_url: absoluteUrl(`/quote/${q.token}?open=1`),
  };
  // Software on the quote: a subscription that renews every month, quarter or year at the chosen (discounted) rate.
  // The one-time items are charged on the first invoice with the first period of software.
  const session = saas.length
    ? await stripe().checkout.sessions.create({
        ...base,
        mode: "subscription",
        line_items: [
          ...saas.map((i) => ({
            quantity: i.qty,
            price_data: {
              currency: "usd", unit_amount: Math.round(i.unit_cents * term.months * (1 - term.discount)),
              recurring: { interval: "month" as const, interval_count: term.months },
              product_data: { name: `${i.name}${term.months > 1 ? `, billed ${term.value} (${Math.round(term.discount * 100)}% off)` : ", billed monthly"}`.slice(0, 250) },
            },
          })),
          ...oneTime,
        ],
        subscription_data: { metadata: meta, description: desc },
      })
    : await stripe().checkout.sessions.create({
        ...base,
        mode: "payment",
        line_items: oneTime,
        payment_intent_data: { description: desc },
      });
  await sql()`update sales_quotes set stripe_session = ${session.id} where id = ${q.id}`;
  return session.url!;
}

// Stripe subscription events for a quote's software: renewals, failed payments, cancellations. Logged on the lead; the rep is told about problems.
export async function quoteSubscriptionEvent(subscriptionId: string, kind: "renewed" | "failed" | "canceled" | "status", detail: { cents?: number; status?: string }) {
  const db = sql();
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where stripe_subscription = ${subscriptionId}`;
  if (!q) return;
  if (kind === "status" && detail.status) { await db`update sales_quotes set subscription_status = ${detail.status} where id = ${q.id}`; return; }
  const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  if (kind === "renewed") {
    await db`update sales_quotes set subscription_status = 'active' where id = ${q.id}`;
    await logLeadEvent(q.lead_id, "paid", `Software renewal paid: ${money(detail.cents ?? 0)} (quote ${quoteNumber(q)}, billed ${termInfo(q.saas_term).value})`, null);
    return;
  }
  if (kind === "canceled") await db`update sales_quotes set subscription_status = 'canceled' where id = ${q.id}`;
  const what = kind === "failed" ? `A software payment of ${money(detail.cents ?? 0)} failed` : "The software subscription was canceled";
  await logLeadEvent(q.lead_id, "quote", `${what} (quote ${quoteNumber(q)})`, null);
  if (lead) await notifyRep(q, lead, `${kind === "failed" ? "Payment failed" : "Subscription canceled"}: ${lead.company || leadName(lead)}`,
    `<p>${esc(what)} for <strong>${esc(lead.company || leadName(lead))}</strong> (${quoteNumber(q)}).</p><p>${kind === "failed" ? "Stripe retries automatically and emails the client. Reach out if it doesn't clear." : "Their software won't renew. Follow up if this wasn't expected."}</p><p><a href="https://dashboard.stripe.com/subscriptions/${encodeURIComponent(subscriptionId)}" style="color:#CF743C">Open it in Stripe</a></p>`);
}

// Stripe confirmed payment (webhook), or nothing was due: finalize.
export async function markPaid(quoteId: string, cents: number, session: string | null) {
  const db = sql();
  const [q] = await db<SalesQuote[]>`update sales_quotes set status = 'paid', paid_at = now(), paid_cents = ${cents}, stripe_session = coalesce(${session}, stripe_session), updated_at = now()
    where id = ${quoteId} and status <> 'paid' and coalesce(flow, 'checkout') = 'checkout' returning *`;
  if (!q) return;
  const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  await db`update leads set status = 'won', updated_at = now() where id = ${q.lead_id} and status not in ('existing-client')`;
  await logLeadEvent(q.lead_id, "paid", `Accepted quote ${quoteNumber(q)} and paid ${money(cents)}${session ? ` (Stripe ${session})` : ""}. Lead marked Won.`, null);
  if (lead) {
    await notifyRep(q, lead, `Quote ${quoteNumber(q)} accepted and paid`, `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} accepted <strong>${esc(q.title)}</strong> and paid <strong>${money(cents)}</strong>.</p><p>Signed by ${esc(q.signed_name || "")}${q.signed_title ? `, ${esc(q.signed_title)}` : ""}. Time to start onboarding and ship the order.</p>`);
    await sendMail(lead.email, `Order confirmed: ${q.title}`,
      emailLayout("Thank you. Your order is confirmed", `<p>Hi ${esc(lead.first_name || "there")},</p><p>We received your signed quote ${quoteNumber(q)} and your payment of <strong>${money(cents)}</strong>. Your Labb team will contact you shortly about onboarding and shipping.</p><p>Lab and MRO services are billed later, only as they are used.</p>`, { href: quoteUrl(q.token), label: "View your quote" }),
      `We received your signed quote ${quoteNumber(q)} and your payment of ${money(cents)}. Your Labb team will contact you shortly. View your quote: ${quoteUrl(q.token)}`);
  }
}

// ---- Job: signed but not paid ----
// A client who signs a card-paid quote and leaves checkout gets an email with a Pay now button: the first
// 30 minutes after signing, a second 2 days later. The rep is told when the first one goes out.
export const payLink = (token: string) => absoluteUrl(`/api/quote/pay?t=${encodeURIComponent(token)}`);
export async function runQuotePayJobs() {
  try {
    const { stripeEnabled } = await import("@/lib/commerce");
    if (!stripeEnabled) return;
    const db = sql();
    const due = await db<{ id: string; token: string; pay_reminders: number }[]>`
      select id, token, pay_reminders from sales_quotes
      where status = 'signed' and paid_at is null and payment_mode = 'labb-card' and signed_at is not null and pay_reminders < 2
        and coalesce(flow, 'checkout') = 'checkout'
        and ((pay_reminders = 0 and signed_at < now() - interval '30 minutes') or (pay_reminders = 1 and pay_reminded_at < now() - interval '2 days'))`;
    for (const d of due) {
      const claimed = await db`update sales_quotes set pay_reminders = pay_reminders + 1, pay_reminded_at = now()
        where id = ${d.id} and pay_reminders = ${d.pay_reminders} and status = 'signed' and paid_at is null
          and coalesce(flow, 'checkout') = 'checkout' returning id`;
      if (!claimed.length) continue;
      const data = await getQuoteByToken(d.token);
      if (!data) continue;
      const { q, items, lead } = data;
      const t = totals(items.filter((i) => !i.excluded), q.saas_term, shipRate(q));
      if (!t.dueToday) continue;
      const to = q.billing?.email || lead.email;
      const first = d.pay_reminders === 0;
      const subject = first ? `Complete your Labb order: ${quoteNumber(q)}` : `Reminder: payment due for Labb order ${quoteNumber(q)}`;
      const body = `<p>Hi ${esc(lead.first_name || "there")},</p><p>Thank you for signing quote ${quoteNumber(q)}${lead.company ? ` for ${esc(lead.company)}` : ""}. Your order is waiting on payment of <strong>${money(t.dueToday)}</strong>${t.monthly ? `, which includes the first ${t.term.period} of software` : ""}.</p><p>Select <strong>Pay now</strong> to finish on our secure checkout page. You can pay by card or bank account. We start onboarding and ship your order as soon as payment is complete.</p><p>Questions? Reply to this email or call (877) 868-9967.</p>`;
      await sendMail(to, subject, emailLayout(first ? "Complete your order" : "Your order is waiting on payment", body, { href: payLink(q.token), label: `Pay now (${money(t.dueToday)})` }),
        `Thank you for signing quote ${quoteNumber(q)}. Your order is waiting on payment of ${money(t.dueToday)}. Pay now: ${payLink(q.token)}`).catch((e) => console.error("[quote] pay reminder", e));
      await logLeadEvent(q.lead_id, "quote", `Sent payment ${first ? "email" : "reminder"} for quote ${quoteNumber(q)} (${money(t.dueToday)}) to ${to}`, null);
      if (first) await notifyRep(q, lead, `Quote ${quoteNumber(q)} signed but not paid`, `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} signed <strong>${esc(q.title)}</strong> but didn't finish paying <strong>${money(t.dueToday)}</strong>. We emailed them a Pay now button. A second reminder goes out in 2 days if it's still unpaid. A quick call usually closes this.</p>`).catch(() => {});
    }
  } catch (e) { console.error("[quote] pay jobs", e); }
}

// ---- New quote system helpers ----
// A CPP member's Provider information starts from their last quote, then their member profile.
export async function providerDefaults(memberId: string): Promise<Provider> {
  const db = sql();
  const [last] = await db<{ provider: Provider | null }[]>`select provider from sales_quotes where member_id = ${memberId} and provider is not null order by updated_at desc limit 1`;
  if (last?.provider) return last.provider;
  const [m] = await db<{ name: string; email: string; phone: string | null; clinic: string | null; legal_name: string | null; address_line1: string | null; address_line2: string | null; city: string | null; state: string | null; postal_code: string | null }[]>`
    select name, email, phone, clinic, legal_name, address_line1, address_line2, city, state, postal_code from members where id = ${memberId}`;
  if (!m) return {};
  return { company: m.clinic || m.legal_name || m.name, address: [m.address_line1, m.address_line2].filter(Boolean).join(", "), city: m.city || "", state: m.state || "", zip: m.postal_code || "", contact: m.name, phone: m.phone || "", email: m.email, about: "" };
}
export function providerFrom(fd: FormData): Provider {
  const g = (k: string, n = 160) => String(fd.get(`p_${k}`) ?? "").trim().slice(0, n);
  return { company: g("company"), address: g("address"), city: g("city", 100), state: g("state", 2).toUpperCase(), zip: g("zip", 10), contact: g("contact", 120), phone: g("phone", 30), email: g("email"), about: g("about", 1200) };
}
// Show the software lines that belong to the chosen platform and take the others off the quote.
export async function applyPlatform(quoteId: string, platform: string) {
  const db = sql();
  const lines = await db<{ id: string; name: string; sku: string | null; category: string | null }[]>`select id::text, name, sku, category from sales_quote_items where quote_id = ${quoteId} and category = 'saas'`;
  for (const l of lines) await db`update sales_quote_items set excluded = ${!softwareFits(l, platform)} where id = ${l.id}`;
}
