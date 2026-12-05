import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { clientIp, field, go } from "@/lib/http";
import "@/lib/admin/executors";
import { decidePending } from "@/lib/pending";

// Approve or Cancel a pending Claude action. Only the id and the decision are read from the form; the
// action itself always comes from the stored row.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/approvals");
  if (!(await sameOrigin())) return go(req, "/admin/approvals");
  const fd = await req.formData();
  const id = field(fd, "id", 64);
  const decision = field(fd, "decision", 20);
  const back = /^[0-9a-f-]{36}$/i.test(id) ? `/admin/approvals/${id}` : "/admin/approvals";
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");

  if (decision !== "approve" && decision !== "cancel") {
    await flash("Choose Approve or Cancel.", "error");
    return go(req, back);
  }
  const ip = clientIp(req.headers);
  const r = await decidePending(id, admin, decision, ip === "unknown" ? null : ip);
  await flash(r.ok ? r.message : r.error, r.ok ? "ok" : "error");
  return go(req, back);
}
