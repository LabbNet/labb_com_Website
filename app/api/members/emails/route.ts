import { currentMember, sameOrigin } from "@/lib/auth";
import { field, go } from "@/lib/http";
import { addAltEmail, removeAltEmail } from "@/lib/memberEmails";

// CPP member adds or removes an alternate email on their own login (My account).
export async function POST(req: Request) {
  const m = await currentMember();
  if (!m) return go(req, "/login?next=/members/account");
  if (!(await sameOrigin()) || m.role !== "member") return go(req, "/members/account");
  const fd = await req.formData();
  const action = field(fd, "action", 10);
  const r = action === "add" ? await addAltEmail(m.id, field(fd, "email", 160), m.id) : await removeAltEmail(m.id, field(fd, "alt", 20), m.id);
  const msg = "error" in r && r.error ? r.error : action === "add" ? `Added ${r.email}. You can now sign in with it.` : `Removed ${r.email}.`;
  return go(req, `/members/account?alt=${"error" in r && r.error ? "err" : "ok"}&altmsg=${encodeURIComponent(msg)}#alt-email`);
}
