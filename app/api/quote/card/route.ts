import { finishCardSetup } from "@/lib/leadToClientCard";
import { getQuoteByToken } from "@/lib/salesQuotes";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

// Stripe Checkout (setup mode) returns here after the lead saves a card. The webhook may finish the same
// session first; finishing is idempotent, so a reload or a late redirect lands on the scheduled page.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const data = await getQuoteByToken(u.searchParams.get("t") || "");
  if (!data) return Response.redirect(absoluteUrl("/"), 303);
  const page = absoluteUrl(`/quote/${data.q.token}`);
  const s = u.searchParams.get("s") || "";
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(s)) return Response.redirect(`${page}?signed=1&e=card`, 303);
  let r: Awaited<ReturnType<typeof finishCardSetup>> = "rejected";
  try {
    r = await finishCardSetup(String(data.q.id), s);
  } catch (e) {
    console.error("[quote] card return", e);
  }
  return Response.redirect(r === "rejected" ? `${page}?signed=1&e=card` : `${page}?scheduled=1`, 303);
}
