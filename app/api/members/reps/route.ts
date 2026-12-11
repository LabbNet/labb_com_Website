import { NextResponse } from "next/server";
import { currentAccount, currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { removeRep, REP_MONTHLY_LABEL, startRepCheckout } from "@/lib/cppReps";
import { field, go } from "@/lib/http";

// CPP member area: add a sales rep ($20/month, paid by card through Stripe Checkout) or remove one.
export async function POST(req: Request) {
  const [account, login] = await Promise.all([currentAccount(), currentMember()]);
  if (!account || !login) return go(req, "/login?next=/members/reps");
  if (!(await sameOrigin())) return go(req, "/members/reps");
  const fd = await req.formData();
  const back = "/members/reps";
  const flash = (msg: string, kind: "ok" | "error" = "ok") => setFlash(msg, kind, undefined, "/members");
  const action = field(fd, "action", 10);

  if (action === "add") {
    if (fd.get("ack_cost") !== "yes") {
      await flash(`Check the box to confirm you understand each sales rep is ${REP_MONTHLY_LABEL}.`, "error");
      return go(req, back);
    }
    const r = await startRepCheckout({
      accountId: account.id,
      accountName: account.clinic || account.name,
      addedById: login.id,
      payerEmail: login.email,
      name: field(fd, "name", 120),
      email: field(fd, "email", 160),
    });
    if ("error" in r && r.error) {
      await flash(r.error, "error");
      return go(req, back);
    }
    return NextResponse.redirect(r.url!, 303);
  }

  if (action === "remove") {
    const r = await removeRep(account.id, field(fd, "rep", 40), login.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Removed ${r.name}. Their login is deleted and the ${REP_MONTHLY_LABEL} charge for this rep has stopped.`);
    return go(req, back);
  }

  return go(req, back);
}
