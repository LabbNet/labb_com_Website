import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { audit, memberEvent, webCtx } from "@/lib/admin/context";
import { field, go } from "@/lib/http";
import { listSessions, revokeFamily } from "@/lib/oauth";

// Settings > Connected Claude sessions > Revoke. An admin can only revoke their own sessions.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/settings");
  if (!(await sameOrigin())) return go(req, "/admin/settings");
  const fd = await req.formData();
  const family = field(fd, "family", 64);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");

  const session = (await listSessions(admin.id)).find((s) => s.family === family);
  if (!session) {
    await flash("That Claude session was already disconnected.", "error");
    return go(req, "/admin/settings");
  }
  await revokeFamily(admin.id, family);
  const ctx = await webCtx(admin);
  await memberEvent(ctx, admin.id, "claude_disconnected", session.clientName);
  await audit(ctx, "claude_session", family, "disconnect", session.clientName);
  await flash(`Disconnected ${session.clientName}.`);
  return go(req, "/admin/settings");
}
