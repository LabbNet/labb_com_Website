import { NextResponse } from "next/server";
import { currentAccount, currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { portalUrl, startBillingCheckout } from "@/lib/cppBilling";
import { field, go } from "@/lib/http";

// CPP member area billing: save a card (Stripe Checkout) or manage the card and invoices (Stripe Customer Portal).
export async function POST(req: Request) {
  const [account, login] = await Promise.all([currentAccount(), currentMember()]);
  if (!account || !login) return go(req, "/login?next=/members/billing");
  if (!(await sameOrigin())) return go(req, "/members/billing");
  const fd = await req.formData();
  const action = field(fd, "action", 10);
  try {
    const r = action === "portal" ? await portalUrl(account.id) : await startBillingCheckout(account.id, login.email);
    if ("error" in r && r.error) {
      await setFlash(r.error, "error", undefined, "/members");
      return go(req, "/members/billing");
    }
    return NextResponse.redirect(r.url!, 303);
  } catch (e) {
    console.error("[cpp-billing] member action", e);
    await setFlash("Billing is unavailable right now. Try again in a few minutes.", "error", undefined, "/members");
    return go(req, "/members/billing");
  }
}
