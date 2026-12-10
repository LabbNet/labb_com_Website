import { stripeEnabled } from "@/lib/commerce";
import { getQuoteByToken, isCheckoutFlow, quoteCheckout } from "@/lib/salesQuotes";
import { absoluteUrl } from "@/lib/site";

// Pay now button in payment emails: opens a fresh Stripe checkout for a signed, unpaid quote.
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("t") || "";
  const data = await getQuoteByToken(token);
  if (!data) return Response.redirect(absoluteUrl("/"), 303);
  const { q, items, lead } = data;
  const page = absoluteUrl(`/quote/${q.token}`);
  if (q.paid_at || q.status === "paid") return Response.redirect(`${page}?paid=1`, 303);
  if (q.status !== "signed" || q.payment_mode !== "labb-card" || !stripeEnabled || !isCheckoutFlow(q)) return Response.redirect(`${page}?open=1`, 303);
  try { return Response.redirect(await quoteCheckout(q, items, lead), 303); } catch (e) { console.error("[quote] pay link", e); return Response.redirect(`${page}?signed=1&e=pay`, 303); }
}
