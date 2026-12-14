import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { getCampaign } from "@/lib/broadcast";
import { field, go } from "@/lib/http";
import { webCtx } from "@/lib/admin/context";
import { deleteCampaign, duplicateCampaign, MAX_HTML, saveCampaign, sendCampaignTest } from "@/lib/admin/campaigns";
import { sendToAudience } from "@/lib/admin/campaignSend";

// Admin -> Email actions. Drafts, tests and copies go through lib/admin/campaigns.ts (shared with the MCP
// tools); sending to an audience goes through lib/admin/campaignSend.ts, which only this route imports.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/email");
  if (!(await sameOrigin())) return go(req, "/admin/email");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const ctx = await webCtx(admin);

  if (action === "save") {
    const id = field(fd, "id", 40);
    let html = String(fd.get("html") ?? "");
    const file = fd.get("file");
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_HTML || !/\.html?$/i.test(file.name)) {
        await flash("Upload an .html file under 900 KB.", "error");
        return go(req, id ? `/admin/email/${id}` : "/admin/email");
      }
      html = await file.text();
    }
    const r = await saveCampaign(ctx, {
      id: id || undefined,
      audience: field(fd, "audience", 20),
      subject: field(fd, "subject", 200),
      preheader: field(fd, "preheader", 200),
      html,
      wrap: fd.get("wrap") === "on",
    });
    if (!r.ok) {
      await flash(r.error, "error");
      return go(req, id ? `/admin/email/${id}` : "/admin/email");
    }
    await flash(r.message);
    return go(req, `/admin/email/${r.data!.id}`);
  }

  const c = await getCampaign(field(fd, "id", 40));
  if (!c) return go(req, "/admin/email");
  const back = `/admin/email/${c.id}`;

  if (action === "test") {
    const r = await sendCampaignTest(ctx, c.id, field(fd, "to", 160).toLowerCase());
    await (r.ok ? flash(r.message) : flash(r.error, "error"));
    return go(req, back);
  }

  if (action === "duplicate") {
    const r = await duplicateCampaign(ctx, c.id);
    if (!r.ok) {
      await flash(r.error, "error");
      return go(req, back);
    }
    await flash(r.message);
    return go(req, `/admin/email/${r.data!.id}`);
  }

  if (action === "delete") {
    const r = await deleteCampaign(ctx, c.id);
    if (!r.ok) {
      await flash(r.error, "error");
      return go(req, back);
    }
    await flash(r.message);
    return go(req, "/admin/email");
  }

  if (action === "send") {
    // An unticked box sends "", which never matches a count, so it gets the same message as a wrong count.
    const r = await sendToAudience(ctx, c.id, fd.get("confirm") === "on" ? field(fd, "count", 10) : "");
    if (!r.ok) await flash(r.error, "error");
    else await flash(r.message, r.data!.failed ? "error" : "ok");
    return go(req, back);
  }

  return go(req, back);
}
