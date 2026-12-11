import { currentAccount, currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { addRep, removeRep, REP_MONTHLY_LABEL } from "@/lib/cppReps";
import { field, go } from "@/lib/http";

// CPP member area: add a sales rep ($20/month on the account's monthly CPP charge) or remove one.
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
    const r = await addRep({ accountId: account.id, addedById: login.id, name: field(fd, "name", 120), email: field(fd, "email", 160) });
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Added ${r.name}. They've been emailed a link to set up their login, and ${REP_MONTHLY_LABEL} was added to your monthly CPP charge.`);
    return go(req, back);
  }

  if (action === "remove") {
    const r = await removeRep(account.id, field(fd, "rep", 40), login.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Removed ${r.name}. Their login is deleted and ${REP_MONTHLY_LABEL} was taken off your monthly CPP charge.`);
    return go(req, back);
  }

  return go(req, back);
}
