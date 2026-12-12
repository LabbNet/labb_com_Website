// labb.com shares its Stripe account with Labb's billing system, so the webhook sees events it didn't
// create. It acts only on its own: sessions carrying one of its metadata kinds (or the legacy certification
// shape), invoices and subscriptions of its sales-quote subscriptions, and CPP billing subscriptions. Everything else is ignored.

export const LABB_KINDS = ["sales-quote", "lead-to-client", "course", "quick-test", "certification", "cpp-billing"] as const;

type Meta = Record<string, unknown> | null | undefined;
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const metaOf = (v: unknown): Meta => {
  const m = asObj(v).metadata;
  return m && typeof m === "object" ? (m as Record<string, unknown>) : null;
};
const kindOf = (m: Meta) => (m && typeof m.kind === "string" && m.kind ? m.kind : null);
const idOf = (v: unknown) => (typeof v === "string" ? v : typeof asObj(v).id === "string" ? (asObj(v).id as string) : null);

export function labbOwnsEvent(event: { type: string; data: { object: unknown } }): boolean {
  const o = event.data.object;
  if (event.type.startsWith("checkout.session.")) {
    const m = metaOf(o);
    const kind = kindOf(m);
    if (kind) return (LABB_KINDS as readonly string[]).includes(kind);
    // Certification sessions created before `kind` was added carry only sku and lmsCourse.
    return !!m && (!!m.sku || !!m.lmsCourse);
  }
  if (event.type.startsWith("invoice.")) {
    const inv = asObj(o);
    const details = asObj(asObj(inv.parent).subscription_details);
    const kind = kindOf(metaOf(details));
    if (kind) return kind === "sales-quote";
    // No metadata: owned only when it belongs to a subscription; the stripe_subscription lookup decides.
    return !!(idOf(inv.subscription) ?? idOf(details.subscription));
  }
  if (event.type.startsWith("customer.subscription.")) {
    const kind = kindOf(metaOf(o));
    // CPP billing (lib/cppBilling.ts) keeps its account in step with these.
    return kind === null || kind === "sales-quote" || kind === "cpp-billing";
  }
  return false;
}
