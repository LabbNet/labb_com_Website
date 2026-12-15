import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AdminCtx } from "@/lib/admin/context";
import {
  CAMPAIGN_NOT_FOUND,
  duplicateCampaign,
  listCampaigns,
  renderPreview,
  reviewCampaign,
  saveCampaign,
  sendCampaignTest,
} from "@/lib/admin/campaigns";
import { AUDIENCES, audienceCounts, getCampaign, SEND_AUDIENCES } from "@/lib/broadcast";
import { allowTestSend } from "@/lib/mcp/limits";
import { DESTRUCTIVE, fromResult, json, propose, READ, tool, toolError, WRITE, type ServerOpts } from "@/lib/mcp/util";

// Email campaign drafts. Claude can write, review and copy drafts and send one test to the acting
// admin's own address. Sending to an audience is only possible from /admin/email; no tool here can.
// Previews use the fixed preview unsubscribe link, so no real per-person link is ever returned.

const CAMPAIGN_ID = z.string().max(64).uuid().describe("Campaign id from campaigns_list.");
// The lists /admin/email offers when composing (main's SEND_AUDIENCES). "High priority" is only ever sent on purpose.
const AUDIENCE = z.enum(SEND_AUDIENCES as [(typeof SEND_AUDIENCES)[number], ...(typeof SEND_AUDIENCES)[number][]]);
const AUDIENCE_HELP = SEND_AUDIENCES.map((a) => `${a} (${AUDIENCES[a].label})`).join("; ");

export function register(server: McpServer, ctx: AdminCtx, opts: ServerOpts): void {
  tool(
    server,
    "campaigns_list",
    {
      title: "List email campaigns",
      description: "Email campaigns (drafts and sent), newest first, without the HTML. At most 200 (default 50).",
      input: { limit: z.number().int().optional().describe("Rows to return, 1 to 200 (default 50).") },
      annotations: READ,
    },
    async (a) => {
      const campaigns = await listCampaigns(a.limit);
      return json({ count: campaigns.length, campaigns });
    },
  );

  tool(
    server,
    "campaign_get",
    {
      title: "Get an email campaign",
      description:
        "One campaign: its settings, the HTML as saved (html), and the full message as a recipient would see it " +
        "(preview_html and preview_text, with a placeholder unsubscribe link).",
      input: { id: CAMPAIGN_ID },
      annotations: READ,
    },
    async (a) => {
      const c = await getCampaign(a.id);
      if (!c) return toolError(CAMPAIGN_NOT_FOUND);
      const preview = renderPreview(c);
      return json({
        id: c.id,
        audience: c.audience,
        audience_label: AUDIENCES[c.audience].label,
        subject: c.subject,
        preheader: c.preheader,
        wrap: c.wrap,
        status: c.status,
        recipients: c.recipients,
        sent: c.sent,
        failed: c.failed,
        error: c.error,
        created_at: c.created_at,
        updated_at: c.updated_at,
        sent_at: c.sent_at,
        created_by: c.created_name,
        sent_by: c.sent_name,
        html: c.html,
        preview_html: preview.html,
        preview_text: preview.text,
      });
    },
  );

  tool(
    server,
    "campaign_review",
    {
      title: "Review an email campaign",
      description:
        "Checks a campaign for problems (subject and preheader length, unsafe or relative links, images without alt text, " +
        "too little text, unsubscribe placement) and returns the issues with the plain-text version.",
      input: { id: CAMPAIGN_ID },
      annotations: READ,
    },
    async (a) => {
      const c = await getCampaign(a.id);
      if (!c) return toolError(CAMPAIGN_NOT_FOUND);
      const r = reviewCampaign(c);
      return json({
        id: c.id,
        subject: c.subject,
        status: c.status,
        errors: r.issues.filter((i) => i.level === "error").length,
        warnings: r.issues.filter((i) => i.level === "warning").length,
        issues: r.issues,
        preview_text: r.text,
      });
    },
  );

  tool(
    server,
    "campaign_save",
    {
      title: "Save an email campaign draft",
      description:
        "Create a draft (leave out id) or edit a draft (with id). Sent campaigns can't be edited; duplicate them instead. " +
        "HTML can be up to 900 KB. This never sends anything.",
      input: {
        id: CAMPAIGN_ID.optional().describe("Leave out to create a new draft."),
        audience: AUDIENCE.describe(`Who it is for: ${AUDIENCE_HELP}.`),
        subject: z.string().max(1000).describe("Subject line, up to 200 characters (60 or less reads best)."),
        preheader: z.string().max(1000).optional().describe("Preview text shown after the subject, up to 200 characters."),
        html: z.string().max(900_000, "The email HTML is too large (900 KB max). Host images online instead of embedding them.").describe("The email body HTML, or a complete HTML email."),
        wrap: z.boolean().describe("true to put the body inside the Labb email frame (logo header)."),
      },
      annotations: WRITE,
    },
    async (a) => fromResult(await saveCampaign(ctx, { id: a.id, audience: a.audience, subject: a.subject, preheader: a.preheader, html: a.html, wrap: a.wrap })),
  );

  tool(
    server,
    "campaign_duplicate",
    {
      title: "Duplicate an email campaign",
      description: "Copy any campaign (draft or sent) into a new draft.",
      input: { id: CAMPAIGN_ID },
      annotations: WRITE,
    },
    async (a) => fromResult(await duplicateCampaign(ctx, a.id)),
  );

  tool(
    server,
    "campaign_send_test",
    {
      title: "Send yourself a test email",
      description:
        "Send one test copy of a campaign to your own admin email address (it can't go anywhere else). " +
        "Up to 10 tests an hour. This never sends to the audience.",
      input: { id: CAMPAIGN_ID },
      annotations: { ...WRITE, openWorldHint: true },
    },
    async (a) => {
      if (!allowTestSend(opts.tokenId)) return toolError("You've sent 10 test emails in the last hour. Wait a while, or send a test from /admin/email.");
      return fromResult(await sendCampaignTest(ctx, a.id, ctx.actor.email));
    },
  );

  tool(
    server,
    "audience_counts",
    {
      title: "Audience sizes",
      description:
        "How many people each list offered in /admin/email would reach now (unsubscribes and Do not send removed; " +
        "high priority contacts are only on their own list). Counts only.",
      input: {},
      annotations: READ,
    },
    async () => {
      const counts = await audienceCounts();
      return json(Object.fromEntries(SEND_AUDIENCES.map((k) => [k, { label: AUDIENCES[k].label, recipients: counts[k] }])));
    },
  );

  tool(
    server,
    "campaign_delete",
    {
      title: "Delete an email draft (needs approval)",
      description: "Ask to delete a draft campaign. Sent campaigns are kept. Nothing changes until the admin opens the returned approval_url and approves it.",
      input: { id: CAMPAIGN_ID },
      annotations: DESTRUCTIVE,
    },
    async (a) => propose(ctx, "campaign_delete", { campaignId: a.id }),
  );
}
