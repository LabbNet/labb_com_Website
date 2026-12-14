import "server-only";
import { sql } from "@/lib/db";
import { AUDIENCES, buildHtml, cleanHtml, getCampaign, isAudience, SEND_AUDIENCES, sendTest, toText, UNSUB, type Campaign } from "@/lib/broadcast";
import { clampLimit } from "@/lib/admin/leads";
import { audit, fail, ok, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import type { Executor } from "@/lib/pending";

// Email campaign drafts shared by the web admin (app/api/admin/email) and the MCP tools: list, save,
// duplicate, delete, a single test message, and a review. Nothing here sends to an audience: that is a
// separate web-only module that only the web email route imports.

export const CAMPAIGN_NOT_FOUND = "Campaign not found.";
export const MAX_HTML = 900_000;
const ONLY_DRAFTS = "Only drafts can be edited. Duplicate a sent email to reuse it.";
const KEEP_SENT = "Sent emails are kept as a record and can't be deleted.";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const isCampaignId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);

/** The unsubscribe link used for every preview and review, so no real per-person link is rendered. */
export const PREVIEW_UNSUB_URL = "https://labb.com/unsubscribe?preview=1";

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

// ---- Reads ----

export type CampaignListItem = Pick<
  Campaign,
  "id" | "audience" | "subject" | "preheader" | "wrap" | "status" | "recipients" | "sent" | "failed" | "created_at" | "updated_at" | "sent_at"
>;

/** Newest first, as the web list orders them, without the HTML. At most 200. */
export async function listCampaigns(limit?: number): Promise<CampaignListItem[]> {
  return sql()<CampaignListItem[]>`
    select id, audience, subject, preheader, wrap, status, recipients, sent, failed, created_at, updated_at, sent_at
    from email_campaigns order by coalesce(sent_at, created_at) desc limit ${clampLimit(limit)}`;
}

/** The full message as a recipient would see it, with the fixed preview unsubscribe link. */
export function renderPreview(c: Pick<Campaign, "audience" | "subject" | "preheader" | "html" | "wrap">): { html: string; text: string } {
  const html = buildHtml(c, PREVIEW_UNSUB_URL);
  return { html, text: toText(html) };
}

// ---- Writes ----

export type CampaignInput = { id?: string; audience: string; subject: string; preheader?: string; html: string; wrap: boolean };

/**
 * Creates a draft, or edits one (drafts only). Messages are the web form's. The audience must be one of
 * main's SEND_AUDIENCES (the lists offered when composing); older lists like "newsletter" are kept only
 * on campaigns already saved with them.
 */
export async function saveCampaign(ctx: AdminCtx, i: CampaignInput): Promise<Result<{ id: string }>> {
  const audience = String(i.audience ?? "").trim();
  const subject = String(i.subject ?? "").trim();
  const preheader = String(i.preheader ?? "").trim();
  const html = String(i.html ?? "");
  const wrap = i.wrap === true;
  const err = !isAudience(audience) || !SEND_AUDIENCES.includes(audience) ? "Choose who gets the email."
    : !subject ? "Enter a subject line."
    : !html.trim() ? "Paste the email HTML or upload an .html file."
    : html.length > MAX_HTML ? "The email HTML is too large (900 KB max). Host images online instead of embedding them."
    // The web form cuts these to 200; other callers are told instead.
    : subject.length > 200 ? "Keep the subject line to 200 characters."
    : preheader.length > 200 ? "Keep the preheader to 200 characters."
    : null;
  if (err) return fail(err);
  if (i.id !== undefined && i.id !== "") {
    const id = i.id;
    if (!isCampaignId(id)) return fail(ONLY_DRAFTS);
    return begin(async (tx) => {
      const [c] = await tx<{ status: string }[]>`select status from email_campaigns where id = ${id} for update`;
      if (!c || c.status !== "draft") return fail(ONLY_DRAFTS);
      await tx`update email_campaigns set audience = ${audience}, subject = ${subject}, preheader = ${preheader}, html = ${html}, wrap = ${wrap},
        updated_at = now() where id = ${id} and status = 'draft'`;
      await audit(ctx, "campaign", id, "saved", subject, tx);
      return ok("Draft saved.", { id });
    });
  }
  return begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`insert into email_campaigns (audience, subject, preheader, html, wrap, created_by)
      values (${audience}, ${subject}, ${preheader}, ${html}, ${wrap}, ${ctx.actor.id}) returning id`;
    await audit(ctx, "campaign", row.id, "created", subject, tx);
    return ok("Draft saved. Check the preview, send yourself a test, then send it.", { id: row.id });
  });
}

/** Copies any campaign (draft or sent) into a new draft owned by the acting admin. */
export async function duplicateCampaign(ctx: AdminCtx, id: string): Promise<Result<{ id: string }>> {
  if (!isCampaignId(id)) return fail(CAMPAIGN_NOT_FOUND);
  return begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into email_campaigns (audience, subject, preheader, html, wrap, created_by)
      select audience, subject, preheader, html, wrap, ${ctx.actor.id} from email_campaigns where id = ${id}
      returning id`;
    if (!row) return fail(CAMPAIGN_NOT_FOUND);
    await audit(ctx, "campaign", row.id, "duplicated", `From ${id}`, tx);
    return ok("Copied into a new draft.", { id: row.id });
  });
}

/** Deletes a draft. Anything that was sent (or is sending) is kept. Checked and deleted under one lock. */
export async function deleteCampaign(ctx: AdminCtx, id: string): Promise<Result> {
  if (!isCampaignId(id)) return fail(CAMPAIGN_NOT_FOUND);
  return begin(async (tx) => {
    const [c] = await tx<{ status: string; subject: string }[]>`select status, subject from email_campaigns where id = ${id} for update`;
    if (!c) return fail(CAMPAIGN_NOT_FOUND);
    if (c.status !== "draft") return fail(KEEP_SENT);
    const gone = await tx`delete from email_campaigns where id = ${id} and status = 'draft' returning id`;
    if (!gone.length) return fail(KEEP_SENT);
    await audit(ctx, "campaign", id, "deleted", c.subject, tx);
    return ok("Draft deleted.");
  });
}

/**
 * One test message to one address, with that address's real unsubscribe link (as the web does). The
 * service accepts any valid address; the MCP tool always passes the acting admin's own email.
 */
export async function sendCampaignTest(ctx: AdminCtx, id: string, to: string): Promise<Result> {
  const c = await getCampaign(String(id ?? ""));
  if (!c) return fail(CAMPAIGN_NOT_FOUND);
  const addr = String(to ?? "").trim().slice(0, 160).toLowerCase();
  if (!EMAIL.test(addr)) return fail("Enter a valid email address for the test.");
  const sent = await sendTest(c, addr);
  await audit(ctx, "campaign", c.id, sent ? "test_sent" : "test_failed", addr);
  return sent ? ok(`Test sent to ${addr}.`) : fail("The test didn't send. Check the mail settings in Admin, Settings.");
}

// ---- Review ----

export type ReviewIssue = { level: "error" | "warning"; message: string };

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};
const short = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}...` : s);

/**
 * Renders the email with the fixed preview unsubscribe link and lists problems. The checks read the
 * campaign's own HTML (before cleanHtml strips javascript: and before the footer adds its links).
 */
export function reviewCampaign(c: Pick<Campaign, "audience" | "subject" | "preheader" | "html" | "wrap">): { html: string; text: string; issues: ReviewIssue[] } {
  const issues: ReviewIssue[] = [];
  const warn = (message: string) => issues.push({ level: "warning", message });
  const error = (message: string) => issues.push({ level: "error", message });
  const raw = c.html ?? "";

  if (c.subject.length > 60) warn(`The subject is ${c.subject.length} characters. Over 60 may be cut off in inboxes.`);
  if (!c.preheader?.trim()) warn("There's no preheader (the preview text shown after the subject).");
  else if (c.preheader.length > 110) warn(`The preheader is ${c.preheader.length} characters. Over 110 may be cut off.`);

  const hrefs = [...raw.matchAll(/<[a-z][^>]*\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map((m) => (m[1] ?? m[2] ?? m[3] ?? "").trim());
  if (!hrefs.length) warn("The email has no links.");
  for (const h of hrefs) {
    // SendGrid substitutions (%%unsubscribe_url%%, and %%lk%% if someone writes it) are filled in per recipient at send time.
    if (h === UNSUB || /^%%[a-z_]+%%$/i.test(h)) continue;
    if (/^javascript:/i.test(h)) error(`A link uses javascript: (${short(h)}). Email clients block it; use an https:// address.`);
    else if (/^(https:\/\/|mailto:|tel:)/i.test(h)) continue;
    else if (/^http:\/\//i.test(h)) warn(`A link uses http:, not https: (${short(h)}).`);
    else warn(`A link isn't a full web address (${short(h) || "empty"}). Relative links don't work in email; use https://...`);
  }

  for (const [tag] of raw.matchAll(/<img\b[^>]*>/gi)) {
    if (!attr(tag, "alt")?.trim()) warn(`An image has no alt text (${short(attr(tag, "src") ?? "no src")}).`);
  }

  const bodyText = toText(cleanHtml(raw));
  if (bodyText.length < 50) warn(`The plain-text version is only ${bodyText.length} characters. Add some real text, not just images.`);

  // buildHtml always appends the unsubscribe footer, so a missing placeholder is only about placement.
  if (!c.wrap && !raw.includes(UNSUB)) {
    warn(`The site adds an unsubscribe footer automatically; add ${UNSUB} to place it yourself.`);
  }

  return { ...renderPreview(c), issues };
}

// ---- Approval executor (registered by the MCP layer, not here) ----

const deleteExecutor: Executor = {
  async validate(input) {
    const id = (input as { campaignId?: unknown } | null)?.campaignId;
    if (!isCampaignId(id)) return { ok: false, error: "campaignId must be a campaign id." };
    const c = await getCampaign(id);
    if (!c) return { ok: false, error: CAMPAIGN_NOT_FOUND };
    if (c.status !== "draft") return { ok: false, error: KEEP_SENT };
    return { ok: true, summary: `Delete the draft email "${c.subject}" to ${AUDIENCES[c.audience].label} (${c.id}).` };
  },
  async run(input, ctx) {
    const id = (input as { campaignId?: unknown } | null)?.campaignId;
    if (!isCampaignId(id)) return { ok: false, error: "campaignId must be a campaign id." };
    // deleteCampaign re-checks "still a draft" under a row lock and deletes only drafts.
    return deleteCampaign(ctx, id);
  },
};

export const campaignExecutors: Record<"campaign_delete", Executor> = { campaign_delete: deleteExecutor };
