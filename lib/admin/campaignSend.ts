import "server-only";
import { sql } from "@/lib/db";
import { getCampaign, recipients, sendCampaign } from "@/lib/broadcast";
import { audit, fail, ok, type AdminCtx, type Result } from "@/lib/admin/context";

// Sending a campaign to its whole audience. Web only: app/api/admin/email/route.ts is the only importer,
// and tests/no-send.test.ts keeps the MCP code and the approval executors away from it.

/**
 * `confirmCount` must equal the current number of recipients (the web passes "" when the confirm box
 * isn't ticked). The draft is claimed (draft → sending) before anything goes out, so a double click
 * can't send twice.
 */
export async function sendToAudience(ctx: AdminCtx, id: string, confirmCount: string): Promise<Result<{ sent: number; failed: number }>> {
  const c = await getCampaign(id);
  if (!c) return fail("Campaign not found.");
  const db = sql();
  const list = await recipients(c.audience);
  if (confirmCount !== String(list.length)) {
    return fail(`Tick the box to confirm sending to ${list.length} people. If the number changed, check it and try again.`);
  }
  if (!list.length) return fail("There's no one to send to.");
  const claimed = await db`update email_campaigns set status = 'sending', recipients = ${list.length}, sent_by = ${ctx.actor.id}, updated_at = now()
    where id = ${c.id} and status = 'draft' returning id`;
  if (!claimed.length) return fail("This email was already sent.");
  const r = await sendCampaign(c);
  const status = r.sent === 0 ? "failed" : "sent";
  await db`update email_campaigns set status = ${status}, sent = ${r.sent}, failed = ${r.failed}, error = ${r.error ?? null},
    sent_at = now(), updated_at = now() where id = ${c.id}`;
  await audit(ctx, "campaign", c.id, "sent", `${list.length} recipients: ${r.sent} sent, ${r.failed} failed`);
  if (status === "failed") return fail(`Nothing was sent. ${r.error ?? ""}`);
  return ok(`Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}${r.failed ? `. ${r.failed} failed.` : "."}`, { sent: r.sent, failed: r.failed });
}
