import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { field, go } from "@/lib/http";
import { isTsStatus } from "@/lib/tradeShows";
import { webCtx } from "@/lib/admin/context";
import { setTradeShowStatus } from "@/lib/admin/catalog";

// Admin updates a trade show request's status and the note the member sees. The write is in
// lib/admin/catalog.ts (shared with the MCP tools).
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/trade-shows");
  if (!(await sameOrigin())) return go(req, "/admin/trade-shows");
  const fd = await req.formData();
  const id = field(fd, "id", 20);
  const status = field(fd, "status", 20);
  const note = field(fd, "admin_note", 500) || null;
  // A bad id or status, or a request that doesn't exist, redirects with no flash, as before.
  if (!/^\d+$/.test(id) || !isTsStatus(status)) return go(req, "/admin/trade-shows");
  const r = await setTradeShowStatus(await webCtx(admin), id, status, note);
  if (r.ok) await setFlash(r.message, "ok", undefined, "/admin");
  return go(req, "/admin/trade-shows");
}
