import { createHash, randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { logLeadEvent, leadName, type LeadRow } from "@/lib/leads";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { absoluteUrl } from "@/lib/site";

// Post-call feedback survey. Labb staff send it to a prospect or client after a call or meeting.
export const SURVEY_QUESTIONS = [
  { key: "value_rating", label: "The value of the meeting or call" },
  { key: "solution_rating", label: "The solution provided" },
  { key: "technology_rating", label: "The technology available" },
  { key: "staff_rating", label: "Labb's staff and responsiveness" },
  { key: "knowledge_rating", label: "Depth of knowledge" },
] as const;
export type SurveyKey = (typeof SURVEY_QUESTIONS)[number]["key"];
export const RATING_LABELS = ["Poor", "Fair", "Good", "Very good", "Excellent"] as const;

export type SurveyRow = {
  id: string; lead_id: string; meeting_id: string | null; sent_to: string; recipient_name: string | null; host_name: string | null;
  sent_by: string | null; sent_at: Date; expires_at: Date; opened_at: Date | null; submitted_at: Date | null; comments: string | null;
} & Record<SurveyKey, number | null>;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function surveyByToken(token: string): Promise<SurveyRow | null> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const [r] = await sql()<SurveyRow[]>`select * from meeting_surveys where token_hash = ${sha256(token)}`;
  return r ?? null;
}
export const surveyOpen = (r: SurveyRow) => !r.submitted_at && new Date(r.expires_at).getTime() > Date.now();

export async function markSurveyOpened(r: SurveyRow) {
  if (!r.opened_at) await sql()`update meeting_surveys set opened_at = now() where id = ${r.id} and opened_at is null`;
}

// Create a survey for a lead (optionally tied to one meeting) and email the link. Logged in the lead's history.
export async function sendSurvey(lead: LeadRow, opts: { meetingId?: string | null; sender: { id: string; name: string; email?: string | null } }) {
  const db = sql();
  let hostName = opts.sender.name;
  let hostEmail = opts.sender.email || null;
  let meetingId: string | null = null;
  if (opts.meetingId && /^\d+$/.test(opts.meetingId)) {
    const [g] = await db<{ id: string; host_name: string; host_email: string }[]>`
      select g.id, m.name as host_name, m.email as host_email from lead_meetings g join members m on m.id = g.host_id
      where g.id = ${opts.meetingId} and g.lead_id = ${lead.id}`;
    if (!g) return { ok: false as const, error: "That meeting wasn't found." };
    meetingId = String(g.id); hostName = g.host_name; hostEmail = g.host_email;
  }
  const token = randomBytes(24).toString("base64url");
  const first = lead.first_name?.trim() || "";
  await db`insert into meeting_surveys (token_hash, lead_id, meeting_id, sent_to, recipient_name, host_name, sent_by)
    values (${sha256(token)}, ${lead.id}, ${meetingId}, ${lead.email}, ${leadName(lead)}, ${hostName}, ${opts.sender.id})`;
  const link = absoluteUrl(`/survey/${token}`);
  const intro = `Your opinion is important to us. In an effort to provide the best possible service, we would like your feedback on your recent call with ${hostName} at Labb. It takes about a minute.`;
  const html = emailLayout("How was your call with Labb?", `
    <p>${first ? `Hi ${esc(first)},` : "Hello,"}</p>
    <p>${esc(intro)}</p>
    <p>We'd like your rating on:</p>
    <ul style="padding-left:20px;line-height:1.7">${SURVEY_QUESTIONS.map((q) => `<li>${esc(q.label)}</li>`).join("")}</ul>
    <p>There's also room to share anything else you'd like us to know.</p>`, { href: link, label: "Share your feedback" });
  const text = `${first ? `Hi ${first},` : "Hello,"}\n\n${intro}\n\nShare your feedback: ${link}\n\nThank you,\nLabb`;
  const sent = await sendMail(lead.email, "How was your call with Labb? Your feedback matters", html, text, { replyTo: hostEmail || undefined });
  await logLeadEvent(lead.id, "survey", `Feedback survey sent to ${lead.email}${meetingId ? " for the meeting" : ""}${sent ? "" : " (email not delivered: no mail provider)"}`, { id: opts.sender.id, name: opts.sender.name });
  return { ok: true as const, sent, link };
}

// Save a response, log it on the lead and tell the sender.
export async function submitSurvey(r: SurveyRow, ratings: Record<SurveyKey, number | null>, comments: string) {
  const db = sql();
  const [saved] = await db<{ id: string }[]>`
    update meeting_surveys set submitted_at = now(), opened_at = coalesce(opened_at, now()),
      value_rating = ${ratings.value_rating}, solution_rating = ${ratings.solution_rating}, technology_rating = ${ratings.technology_rating},
      staff_rating = ${ratings.staff_rating}, knowledge_rating = ${ratings.knowledge_rating}, comments = ${comments || null}
    where id = ${r.id} and submitted_at is null returning id`;
  if (!saved) return false;
  const summary = SURVEY_QUESTIONS.map((q) => `${q.label}: ${ratings[q.key] ? `${ratings[q.key]}/5` : "N/A"}`).join("; ");
  await logLeadEvent(r.lead_id, "survey-answered", `${summary}${comments ? `. Comments: ${comments}` : ""}`, { id: null as unknown as string, name: r.recipient_name || r.sent_to });
  const to = new Set<string>(["info@labb.com"]);
  if (r.sent_by) {
    const [m] = await db<{ email: string }[]>`select email from members where id = ${r.sent_by}`;
    if (m?.email) to.add(m.email);
  }
  const rows = SURVEY_QUESTIONS.map((q) => `<tr><td style="padding:6px 12px 6px 0">${esc(q.label)}</td><td style="padding:6px 0;font-weight:bold">${ratings[q.key] ? `${ratings[q.key]} of 5 (${RATING_LABELS[ratings[q.key]! - 1]})` : "Not applicable"}</td></tr>`).join("");
  const html = emailLayout(`Survey answered: ${esc(r.recipient_name || r.sent_to)}`, `
    <p>${esc(r.recipient_name || r.sent_to)} (${esc(r.sent_to)}) answered the feedback survey${r.host_name ? ` for their call with ${esc(r.host_name)}` : ""}.</p>
    <table style="border-collapse:collapse;font-size:14px">${rows}</table>
    ${comments ? `<p style="margin-top:16px"><strong>Additional details:</strong><br>${esc(comments).replace(/\n/g, "<br>")}</p>` : ""}`,
    { href: absoluteUrl(`/admin/leads/${r.lead_id}`), label: "Open the lead" });
  await sendMail([...to], `Survey answered: ${r.recipient_name || r.sent_to}`, html, `${r.recipient_name || r.sent_to} answered the feedback survey.\n${summary}\n${comments ? `\nAdditional details: ${comments}\n` : ""}\n${absoluteUrl(`/admin/leads/${r.lead_id}`)}`);
  return true;
}
