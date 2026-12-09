import "server-only";
// Lead to client: save the lead's card to an explicit Stripe customer with Checkout setup mode. Nothing
// is charged: no line items, no payment intent, no subscription. Finishing is idempotent, because the
// success redirect and the webhook can both arrive, and the lead can reload the success URL.
import type Stripe from "stripe";
import { stripe } from "@/lib/commerce";
import { sql } from "@/lib/db";
import { leadName, type LeadRow } from "@/lib/leads";
import { AUTOPAY_CONSENT_TEXT, LC_KIND } from "@/lib/leadToClient";
import type { SalesQuote } from "@/lib/salesQuotes";
import { absoluteUrl } from "@/lib/site";

const metaFor = (q: Pick<SalesQuote, "id" | "lead_id">) => ({ kind: LC_KIND, quoteId: String(q.id), leadId: String(q.lead_id) });

/** Runs once per signed → scheduled transition (confirmation email, lead event, rep notice). */
export async function onScheduled(quoteId: string): Promise<void> {
  void quoteId; // Filled in by the signing-page task.
}

/** Indirection so the transition hook can be observed in tests. */
export const cardHooks = { onScheduled: (quoteId: string) => onScheduled(quoteId) };

/** Creates (once) the quote's Stripe customer and returns a Checkout setup-mode URL for saving the card. */
export async function startCardSetup(q: SalesQuote, lead: LeadRow): Promise<string> {
  const meta = metaFor(q);
  let customer = q.stripe_customer;
  if (!customer) {
    const c = await stripe().customers.create(
      {
        email: q.billing?.email || lead.email,
        name: (lead.company || leadName(lead)).slice(0, 250),
        ...(q.billing?.phone ? { phone: q.billing.phone } : {}),
        metadata: meta,
      },
      { idempotencyKey: `lc-customer-${q.id}` },
    );
    customer = c.id;
    await sql()`update sales_quotes set stripe_customer = ${customer}, updated_at = now() where id = ${q.id} and stripe_customer is null`;
  }
  const token = encodeURIComponent(q.token);
  const session = await stripe().checkout.sessions.create({
    mode: "setup",
    customer,
    // Card only. This Stripe API version replaced payment_method_types with allowed_payment_method_types.
    allowed_payment_method_types: ["card"],
    metadata: meta,
    setup_intent_data: { metadata: meta },
    custom_text: { submit: { message: AUTOPAY_CONSENT_TEXT } },
    // {CHECKOUT_SESSION_ID} is filled in by Stripe, so it must stay unencoded.
    success_url: absoluteUrl(`/api/quote/card?t=${token}&s={CHECKOUT_SESSION_ID}`),
    cancel_url: absoluteUrl(`/quote/${token}?signed=1`),
  });
  return session.url!;
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id ?? null);

/**
 * Checks a completed setup session belongs to this quote and its customer, then moves the quote from
 * signed to scheduled exactly once. "already" when it was scheduled (or later) before this call.
 */
export async function finishCardSetup(quoteId: string, sessionId: string): Promise<"scheduled" | "already" | "rejected"> {
  const db = sql();
  const id = /^\d+$/.test(quoteId) ? quoteId : "0";
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where id = ${id}`;
  if (!q || q.flow !== "lead-to-client" || !q.stripe_customer) return "rejected";

  const s: Stripe.Checkout.Session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent"] });
  const si = typeof s.setup_intent === "object" ? s.setup_intent : null;
  const pm = idOf(si?.payment_method);
  const ok =
    s.id === sessionId &&
    s.status === "complete" &&
    s.mode === "setup" &&
    s.metadata?.kind === LC_KIND &&
    s.metadata?.quoteId === String(q.id) &&
    idOf(s.customer) === q.stripe_customer &&
    si?.status === "succeeded" &&
    idOf(si.customer) === q.stripe_customer &&
    !!pm;
  if (!ok) return "rejected";

  const [row] = await db<{ id: string }[]>`update sales_quotes set status = 'scheduled', stripe_payment_method = ${pm},
      card_session = ${s.id}, updated_at = now()
    where id = ${q.id} and status = 'signed' and flow = 'lead-to-client' returning id`;
  if (!row) {
    const [now] = await db<{ status: string }[]>`select status from sales_quotes where id = ${q.id}`;
    return ["scheduled", "started", "handover_failed"].includes(now?.status ?? "") ? "already" : "rejected";
  }
  try {
    await cardHooks.onScheduled(String(q.id));
  } catch (e) {
    console.error("[quote] card saved, follow-up failed", q.id, e);
  }
  return "scheduled";
}
