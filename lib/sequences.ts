import "server-only";
import { sql } from "@/lib/db";
import { esc, sendMail } from "@/lib/mail";
import { listFooter, oneClickUrl, toText, unsubUrl } from "@/lib/broadcast";
import { getResource } from "@/lib/resources";
import { site } from "@/lib/site";
import { linkToken, tagLinks } from "@/lib/visitors";
import { emailShell, fill, guideRoute, renderBody, varsFor, type SeqMember, type SeqVars } from "@/lib/seqRender";

// Guidebook promotional sequences: five emails over about two and a half weeks that deliver a guidebook
// and then feature the News articles written for it. Labb admins can start any sequence for a lead.
// CPP members can start the employer sequences for their own leads; replies then go to the member.

export type SequenceId =
  | "employer-campaign"
  | "construction-screening-guidebook" | "manufacturing-screening-guidebook" | "logistics-screening-guidebook"
  | "employers-guidebook" | "healthcare-screening-guidebook" | "hospitality-screening-guidebook"
  | "drug-testing-cost-guidebook" | "clinic-owners-guidebook" | "background-screening-guidebook";

type Def = { id: SequenceId; audience: "employer" | "clinic"; cpp: boolean; name?: string; title?: string };
export const CAMPAIGN: SequenceId = "employer-campaign";
const DEFS: Def[] = [
  { id: "employers-guidebook", audience: "employer", cpp: true },
  { id: "construction-screening-guidebook", audience: "employer", cpp: true },
  { id: "manufacturing-screening-guidebook", audience: "employer", cpp: true },
  { id: "logistics-screening-guidebook", audience: "employer", cpp: true },
  { id: "healthcare-screening-guidebook", audience: "employer", cpp: true },
  { id: "hospitality-screening-guidebook", audience: "employer", cpp: true },
  { id: "drug-testing-cost-guidebook", audience: "employer", cpp: true },
  { id: "clinic-owners-guidebook", audience: "clinic", cpp: false },
  { id: "background-screening-guidebook", audience: "clinic", cpp: false },
];

export const SEQUENCES = DEFS.map((d) => {
  const r = getResource(d.id);
  return { ...d, name: d.name ?? r!.shortTitle, title: d.title ?? r!.title };
});
export const CPP_SEQUENCES = SEQUENCES.filter((s) => s.cpp);
// What a CPP member can start for a lead: Labb-written follow-up sequences marked for the CPP (Admin > Sequences),
// then the guidebook sequences.
export type CppSequenceOption = { id: string; name: string; group: "follow-up" | "guidebook"; emails: number; days: number };
export async function cppSequenceOptions(): Promise<CppSequenceOption[]> {
  const custom = await sql()<{ slug: string; name: string; emails: number; days: number }[]>`
    select s.slug, s.name, count(t.id)::int as emails, coalesce(max(t.day), 0)::int as days
    from email_sequences s join sequence_steps t on t.sequence = s.slug and t.kind = 'email'
    where s.cpp and not s.archived group by s.slug, s.name, s.created_at order by s.created_at`.catch(() => []);
  for (const c of custom) customNames.set(c.slug, c.name);
  return [
    ...custom.map((c) => ({ id: c.slug, name: c.name, group: "follow-up" as const, emails: c.emails, days: c.days })),
    ...CPP_SEQUENCES.map((q) => ({ id: q.id, name: q.name, group: "guidebook" as const, emails: STEP_DAYS.length, days: STEP_DAYS[STEP_DAYS.length - 1] })),
  ];
}
export const isSequence = (id: string) => SEQUENCES.some((s) => s.id === id);
// Names of sequences made in the editor (kept current by listCustom and getCustom).
const customNames = new Map<string, string>([["employer-campaign", "Employer guidebook campaign"]]);
export const sequenceName = (id: string) => SEQUENCES.find((s) => s.id === id)?.name ?? customNames.get(id) ?? id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

// Day each email goes out, counted from the start. Steps 1 to 3 are the guidebook's articles.
export const STEP_DAYS = [0, 3, 7, 12, 18];
export const STEP_LABELS = ["The guidebook", "Article 1", "Article 2", "Article 3", "Next steps"];

type Starter = { id: string; name: string; email: string; clinic: string | null; role: string };
type LeadLite = { id: string; email: string; first_name: string | null; last_name: string | null; company: string | null };

export async function startSequence(seq: string, lead: Omit<LeadLite, "id"> & { id: string | null }, by: Starter | null, asPartner: boolean, opts: { dispatch?: boolean; startAt?: Date } = {}) {
  const custom = await getCustom(seq);
  const def = custom ? { name: custom.seq.name, cpp: custom.seq.cpp } : SEQUENCES.find((s) => s.id === seq);
  if (!def || custom?.seq.archived) return { ok: false as const, error: "Choose a sequence." };
  if (custom && !custom.emails.length) return { ok: false as const, error: `${def.name} has no emails yet.` };
  if (asPartner && (!def.cpp || !by)) return { ok: false as const, error: "That sequence isn't available to CPP members." };
  const db = sql();
  const email = lead.email.toLowerCase();
  const [sup] = await db`select 1 from email_suppressions where email = ${email} and audience in ('sequences', 'all')`;
  if (sup) return { ok: false as const, error: `${email} is on the do-not-send list or unsubscribed from these emails.` };
  const [dup] = await db`select 1 from sequence_runs where lower(email) = ${email} and sequence = ${seq} and status = 'active'`;
  if (dup) return { ok: false as const, error: `${def.name} is already running for ${email}.` };
  const name = [lead.first_name, lead.last_name].filter(Boolean).join(" ") || null;
  const start = opts.startAt && opts.startAt > new Date() ? opts.startAt : new Date();
  const [run] = await db<{ id: string }[]>`
    insert into sequence_runs (sequence, lead_id, email, name, company, started_by, partner_id, start_at)
    values (${seq}, ${lead.id}, ${email}, ${name}, ${lead.company}, ${by?.id ?? null}, ${asPartner && by ? by.id : null}, ${start}) returning id`;
  const plan = custom ? custom.emails.map((x) => [x.id, x.day] as const) : STEP_DAYS.map((d, i) => [i, d] as const);
  for (const [step, days] of plan) {
    await db`insert into sequence_sends (run_id, step, due_at) values (${run.id}, ${step}, send_slot(${start}::timestamptz + make_interval(days => ${days})))`;
  }
  await spaceRun(run.id);
  // The first email goes out now rather than waiting for the next dispatch.
  if (opts.dispatch !== false) await dispatchSequences(true).catch((e) => console.error("[sequences] first send", e));
  return { ok: true as const, runId: run.id, name: def.name };
}

export async function stopSequence(runId: string) {
  const db = sql();
  await db`update sequence_runs set status = 'stopped', updated_at = now() where id = ${runId} and status = 'active'`;
  await db`update sequence_sends set status = 'canceled' where run_id = ${runId} and status = 'queued'`;
}

export type RunRow = {
  id: string; sequence: string; lead_id: string | null; email: string; status: string; created_at: Date;
  partner_id: string | null; starter_name: string | null; sent: number; total: number; next_due: Date | null;
};
export async function runsForLeads(leadIds: string[]) {
  if (!leadIds.length) return [];
  return sql()<RunRow[]>`
    select r.id, r.sequence, r.lead_id, r.email, r.status, r.created_at, r.partner_id, m.name as starter_name,
      (select count(*)::int from sequence_sends s where s.run_id = r.id and s.status = 'sent') as sent,
      (select count(*)::int from sequence_sends s where s.run_id = r.id and s.status <> 'canceled') as total,
      (select min(due_at) from sequence_sends s where s.run_id = r.id and s.status = 'queued') as next_due
    from sequence_runs r left join members m on m.id = r.started_by
    where r.lead_id = any(${leadIds}) order by r.created_at desc`;
}

// ---- Sending ----
const utm = (seq: string, step: number) => `utm_source=email&utm_medium=guidebook-sequence&utm_campaign=${seq}&utm_content=step${step}`;
const link = (path: string, seq: string, step: number) => `${site.url}${path}${path.includes("?") ? "&" : "?"}${utm(seq, step)}`;
const button = (href: string, label: string) =>
  `<p style="margin:26px 0"><a href="${href}" style="background:#CF743C;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block">${esc(label)}</a></p>`;

type Run = { id: string; sequence: SequenceId; email: string; name: string | null; company: string | null; partner_id: string | null; lead_id?: string | null; industry?: string | null };
type Partner = { name: string; email: string; clinic: string | null; phone: string | null };

type Msg = { subject: string; body: string; preheader?: string };
async function compose(run: Run, step: number, partner: Partner | null): Promise<Msg | null> {
  const g = getResource(run.sequence)!;
  const first = run.name?.split(" ")[0];
  const hi = `<p>${first ? `Hi ${esc(first)},` : "Hello,"}</p>`;
  const from = partner ? esc(partner.clinic || partner.name) : "Labb";
  const sign = partner
    ? `<p>${esc(partner.name)}${partner.clinic ? `<br>${esc(partner.clinic)}` : ""}${partner.phone ? `<br>${esc(partner.phone)}` : ""}<br><span style="color:#5f6a74;font-size:13px">A Labb Channel Partner</span></p>`
    : `<p>The Labb team<br><a href="mailto:info@labb.com" style="color:#CF743C">info@labb.com</a></p>`;
  const guideUrl = link(`/resources/${g.slug}`, run.sequence, step);
  const clinic = DEFS.find((d) => d.id === run.sequence)?.audience === "clinic";

  if (step === 0) {
    const chapters = g.chapters.slice(0, 5).map((c) => `<li style="margin-bottom:6px"><strong>${esc(c.title)}.</strong> ${esc(c.body)}</li>`).join("");
    return {
      subject: `Your free ${g.shortTitle}`,
      body: `${hi}<p>${partner ? `${from} wanted you to have` : "Here is"} a free copy of the <strong>${esc(g.title)}</strong>. ${esc(g.lede)}</p>
        <p>Inside:</p><ul style="padding-left:20px">${chapters}</ul>${button(guideUrl, "Get the guidebook")}
        <p>Over the next couple of weeks we'll send a few short articles that put the guidebook to work.</p>${sign}`,
    };
  }
  if (step >= 1 && step <= 3) {
    const arts = await sql()<{ slug: string; title: string; description: string }[]>`
      select slug, title, description from articles where guidebook = ${run.sequence} and status = 'published' and publish_at <= now()
      order by publish_at desc, id limit 3`;
    const a = arts[step - 1];
    if (!a) return null; // no article for this step: skip it
    return {
      subject: a.title,
      body: `${hi}<p>${esc(a.description)}</p>${button(link(`/news/${a.slug}`, run.sequence, step), "Read the article")}
        <p style="color:#5f6a74;font-size:14px">From the <a href="${guideUrl}" style="color:#CF743C">${esc(g.shortTitle)}</a>.</p>${sign}`,
    };
  }
  return {
    subject: partner ? `Questions about your screening program?` : `Ready to put the ${g.shortTitle} to work?`,
    body: partner
      ? `${hi}<p>I hope the ${esc(g.shortTitle)} and the articles were useful. If you'd like help setting up testing, moving it in-house or adding background checks, just reply to this email and I'll get back to you.</p>${sign}`
      : `${hi}<p>I hope the ${esc(g.shortTitle)} and the articles were useful. When you're ready, we can help you set up testing, move it in-house or add background checks, through Labb or a partner clinic near you.</p>
        ${clinic ? button(link("/channel-partner-program", run.sequence, step), "Explore the Channel Partner Program") : button(link("/get-a-quote", run.sequence, step), "Get a quote")}
        <p>Or just reply to this email.</p>${sign}`,
  };
}

function wrap(subject: string, body: string, unsub: string, preheader?: string, why?: string) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title></head><body style="margin:0;padding:0">${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:#404951;padding:18px 28px;border-bottom:4px solid #CF743C"><img src="${site.url}/brand/labb-logo-white.png" alt="Labb" width="96" style="display:block;border:0;height:auto"></td></tr>
<tr><td style="padding:28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#404951">${body}</td></tr>
</table>${listFooter("sequences", unsub, why)}</td></tr></table></body></html>`;
}

async function sendOne(sendId: string) {
  const db = sql();
  const [s] = await db<{ id: string; step: number; run_id: string }[]>`
    update sequence_sends set status = 'sending' where id = ${sendId} and status = 'queued' returning id, step, run_id`;
  if (!s) return;
  const [run] = await db<(Run & { status: string })[]>`select r.id, r.sequence, r.email, r.name, r.company, r.partner_id, r.status, r.lead_id from sequence_runs r where r.id = ${s.run_id}`;
  const done = async (status: string, error: string | null = null) => {
    await db`update sequence_sends set status = ${status}, error = ${error}, sent_at = case when ${status} = 'sent' then now() else null end where id = ${s.id}`;
    const [left] = await db`select 1 from sequence_sends where run_id = ${s.run_id} and status in ('queued', 'sending')`;
    if (!left) await db`update sequence_runs set status = 'completed', updated_at = now() where id = ${s.run_id} and status = 'active'`;
  };
  if (!run || run.status !== "active") return done("canceled");
  const [sup] = await db`select 1 from email_suppressions where email = ${run.email} and audience in ('sequences', 'all')`;
  if (sup) {
    await db`update sequence_runs set status = 'unsubscribed', updated_at = now() where id = ${run.id}`;
    await db`update sequence_sends set status = 'canceled' where run_id = ${run.id} and status in ('queued', 'sending')`;
    return;
  }
  if (!isSequence(run.sequence)) return sendCustom(s, run);
  const [partner] = run.partner_id
    ? await db<Partner[]>`select name, email, clinic, phone from members where id = ${run.partner_id}`
    : [null];
  const msg = await compose(run, s.step, partner ?? null);
  if (!msg) return done("canceled", "No article for this step");
  const html = tagLinks(wrap(msg.subject, msg.body, unsubUrl(run.email, "sequences"), msg.preheader), linkToken(run.email));
  const ok = await sendMail(run.email, msg.subject, html, toText(html), {
    replyTo: partner?.email || "info@labb.com",
    ...(partner ? { from: `${(partner.clinic || partner.name).replace(/[<>"]/g, "")} via Labb <info@mail.labb.com>` } : {}),
    headers: { "List-Unsubscribe": `<${oneClickUrl(run.email, "sequences")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    track: { sequence_run: String(run.id), step: String(s.step) },
  });
  await done(ok ? "sent" : "failed", ok ? null : "Mail not sent (check the mail settings)");
}

// Sends every sequence email whose day has come. Called alongside scheduled social posts.
// Daily send cap, to warm up the sending reputation: from the start date, 800 a weekday for 30 days, 1,600 to day 60,
// 2,400 to day 120, then no cap. Follow-ups (people who already got an email) go first; first emails fill what's left.
// When the day is full, anything still due moves to the next weekday with the rest of that person's schedule, so
// their spacing stays the same.
export const SEND_CAP_START = "2026-12-01";
export function sendCapFor(now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const day = Math.floor((Date.parse(today) - Date.parse(SEND_CAP_START)) / 86_400_000);
  return day < 30 ? 800 : day < 60 ? 1600 : day < 120 ? 2400 : null;
}
// Transportation sequence's own daily cap (inside the overall cap): 150 on the start day, 450 a weekday through
// day 30, 750 a weekday through day 60, then no cap of its own. Follow-ups go first here too.
export const TRANSPORT_CAP_START = "2026-12-09";
export function transportCapFor(now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const day = Math.floor((Date.parse(today) - Date.parse(TRANSPORT_CAP_START)) / 86_400_000);
  return day <= 0 ? 150 : day < 30 ? 450 : day < 60 ? 750 : null;
}
async function sentTodayFor(seq: string) {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from sequence_sends s join sequence_runs r on r.id = s.run_id
    where r.sequence = ${seq} and s.status in ('sent', 'sending') and s.sent_at >= (date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York')`;
  return r?.n ?? 0;
}
async function sentToday() {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from sequence_sends
    where status in ('sent', 'sending') and sent_at >= (date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York')`;
  return r?.n ?? 0;
}
async function deferDue(onlySeq: string | null = null) {
  const db = sql();
  const runs = await db<{ run_id: string }[]>`
    with d as (select s.run_id, min(s.due_at) as first_due from sequence_sends s join sequence_runs r on r.id = s.run_id
      where s.status = 'queued' and s.due_at <= now() and not exists (select 1 from email_sequences e where e.slug = r.sequence and e.paused)
        and (${onlySeq}::text is null or r.sequence = ${onlySeq})
      group by s.run_id)
    update sequence_sends s set due_at = send_slot(s.due_at + (send_slot(now() + interval '1 day') - d.first_due))
    from d where s.run_id = d.run_id and s.status = 'queued' returning s.run_id`;
  const ids = [...new Set(runs.map((r) => r.run_id))];
  for (const id of ids) await spaceRun(id);
  if (ids.length) console.log(`[sequences] daily cap reached; ${ids.length} people moved to the next weekday`);
}
export async function dispatchSequences(force = false) {
  void force;
  // Weekdays only. Anything due over a weekend waits for Monday.
  if (isWeekendEt(new Date())) return 0;
  const cap = sendCapFor();
  let room = 50;
  if (cap !== null) {
    room = Math.min(50, cap - (await sentToday()));
    if (room <= 0) { await deferDue(); return 0; }
  }
  // The transportation sequence's own cap: when it's full, its due emails move to the next weekday.
  const tCap = transportCapFor();
  let tRoom = tCap === null ? Infinity : tCap - (await sentTodayFor(TRANSPORT_CAMPAIGN));
  if (tRoom <= 0) await deferDue(TRANSPORT_CAMPAIGN);
  // Paused sequences send nothing. Follow-ups first, then first emails, oldest first.
  const rows = await sql()<{ id: string; sequence: string }[]>`select s.id, r.sequence from sequence_sends s join sequence_runs r on r.id = s.run_id
    where s.status = 'queued' and s.due_at <= now()
      and not exists (select 1 from email_sequences e where e.slug = r.sequence and e.paused)
      and (r.sequence <> ${TRANSPORT_CAMPAIGN} or ${tRoom > 0})
    order by exists (select 1 from sequence_sends p where p.run_id = s.run_id and p.status = 'sent') desc, s.due_at limit ${room}`;
  const due = rows.filter((d) => d.sequence !== TRANSPORT_CAMPAIGN || tRoom-- > 0);
  for (const d of due) {
    try {
      await sendOne(d.id);
    } catch (e) {
      console.error("[sequences] send failed", d.id, e);
      await sql()`update sequence_sends set status = 'failed', error = ${e instanceof Error ? e.message.slice(0, 300) : "error"} where id = ${d.id}`;
    }
  }
  return due.length;
}

// Preview of every email in a sequence, for admins.
export async function previewSequence(seq: SequenceId, asPartner: Partner | null, industry?: string) {
  const run: Run = { id: "0", sequence: seq, email: "preview@example.com", name: "Alex Sample", company: "Sample Co", partner_id: null, industry: industry ?? "" };
  const out: { step: number; day: number; subject: string; preheader?: string; html: string }[] = [];
  for (const [step, day] of STEP_DAYS.entries()) {
    const m = await compose(run, step, asPartner);
    if (m) out.push({ step, day, subject: m.subject, preheader: m.preheader, html: wrap(m.subject, m.body, "#", m.preheader) });
  }
  return out;
}


// ---- Editable sequences (email_sequences / sequence_steps) ----
// Content, sender and timing are edited at /admin/sequences/<slug>. Each person runs on their own clock from their
// start date. A run ends early, with a thank-you, when the person downloads a guidebook or asks for a quote, and
// quietly when a rep moves the lead along. The employer guidebook campaign is the first of these.
export const CAMPAIGN_AUTO_KEY = "employer_campaign_auto";
export type CustomSeq = { slug: string; name: string; description: string | null; from_name: string; reply_to: string; footer_why: string | null; archived: boolean; paused: boolean; paused_at: Date | null; cpp: boolean; stop_on: string[] | null };
export type Step = { id: number; sequence: string; kind: "email" | "thanks-download" | "thanks-quote"; day: number; subject: string; preheader: string | null; body: string };

export async function listCustom() {
  return sql()<(CustomSeq & { steps: number; active: number; total: number })[]>`
    select s.*, (select count(*)::int from sequence_steps t where t.sequence = s.slug and t.kind = 'email') as steps,
      (select count(*)::int from sequence_runs r where r.sequence = s.slug and r.status = 'active') as active,
      (select count(*)::int from sequence_runs r where r.sequence = s.slug) as total
    from email_sequences s where not s.archived order by s.created_at`.catch(() => [] as never[]).then((rows) => { for (const r of rows) customNames.set(r.slug, r.name); return rows; });
}
export async function getCustom(slug: string) {
  const [seq] = await sql()<CustomSeq[]>`select * from email_sequences where slug = ${slug}`.catch(() => []);
  if (!seq) return null;
  customNames.set(seq.slug, seq.name);
  const steps = await sql()<Step[]>`select id, sequence, kind, day, subject, preheader, body from sequence_steps where sequence = ${slug} order by (kind <> 'email'), day, id`;
  return { seq, steps, emails: steps.filter((x) => x.kind === "email") };
}
export const campaignRoute = guideRoute;

// The industry used for the guidebook button: the CRM record's employer type, else the lead's.
async function industryFor(email: string, leadId?: string | null) {
  const [r] = await sql()<{ industry: string | null }[]>`
    select coalesce((select industry from crm_people where key = ${email.toLowerCase()} and industry is not null),
      (select industry from leads where ${leadId ?? null}::bigint is not null and id = ${leadId ?? null}::bigint),
      (select industry from leads where lower(email) = ${email.toLowerCase()} and industry is not null order by created_at desc limit 1)) as industry`;
  return r?.industry ?? null;
}

const seqUtm = (seq: string, step: number | string) => `utm_source=email&utm_medium=sequence&utm_campaign=${seq}&utm_content=email-${step}`;
const customFooter = (unsub: string, why: string | null, v?: SeqVars) => listFooter("sequences", unsub, (why && v ? fill(why, v) : why) || undefined);
const logo = () => `${site.url}/brand/labb-logo-white.png`;

export function renderStep(step: Pick<Step, "subject" | "preheader" | "body">, v: ReturnType<typeof varsFor>, footer: string) {
  const subject = fill(step.subject, v);
  return { subject, preheader: step.preheader ? fill(step.preheader, v) : null, html: emailShell({ subject, preheader: step.preheader ? fill(step.preheader, v) : null, body: renderBody(step.body, v), footer, logo: logo() }) };
}
export const SAMPLE_MEMBER: SeqMember = { name: "Jane Smith", email: "jane@sampleclinic.com", clinic: "Sample Testing Clinic", phone: "(555) 555-0100", booking_slug: "sample-testing" };
export const sampleFooter = (why: string | null, cpp = false) => customFooter("#", why, cpp ? sampleVars(null, true) : sampleVars(null));
export const sampleVars = (industry: string | null, cpp = false) => varsFor({ name: "Alex Sample", company: "Sample Co", industry, siteUrl: site.url, member: cpp ? SAMPLE_MEMBER : null });

async function sendCustomStep(run: Run, seq: CustomSeq, step: Step, tag: string) {
  // Started by a CPP member: sent from their clinic via Labb, replies to them, signed with their details.
  const [member] = run.partner_id
    ? await sql()<SeqMember[]>`select name, email, clinic, phone, booking_slug from members where id = ${run.partner_id}`
    : [null];
  const v = varsFor({ name: run.name, company: run.company, industry: await industryFor(run.email, run.lead_id), siteUrl: site.url, utm: seqUtm(seq.slug, tag), member });
  const m = renderStep(step, v, customFooter(unsubUrl(run.email, "sequences"), seq.footer_why, v));
  const html = tagLinks(m.html, linkToken(run.email));
  const fromName = member ? `${member.clinic || member.name} via Labb` : seq.from_name;
  return sendMail(run.email, m.subject, html, toText(html), {
    replyTo: member?.email || seq.reply_to || "info@labb.com", from: `${fromName.replace(/[<>"]/g, "")} <info@mail.labb.com>`,
    headers: { "List-Unsubscribe": `<${oneClickUrl(run.email, "sequences")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    track: { sequence_run: String(run.id), step: tag },
  });
}

// One step to one address, for "Send me a test".
export async function sendTestStep(slug: string, stepId: number, to: string, industry: string | null) {
  const c = await getCustom(slug);
  const step = c?.steps.find((x) => x.id === stepId);
  if (!c || !step) return false;
  const v = varsFor({ name: "Alex Sample", company: "Sample Co", industry, siteUrl: site.url, member: c.seq.cpp ? SAMPLE_MEMBER : null });
  const m = renderStep(step, v, customFooter("#", c.seq.footer_why, v));
  return sendMail(to, `[Test] ${m.subject}`, m.html, toText(m.html), { replyTo: c.seq.reply_to, from: `${c.seq.from_name.replace(/[<>"]/g, "")} <info@mail.labb.com>` });
}

async function stopCustom(runId: string, reason: string, sendId?: string) {
  const db = sql();
  await db`update sequence_runs set status = 'converted', exit_reason = ${reason}, updated_at = now() where id = ${runId} and status = 'active'`;
  await db`update sequence_sends set status = 'canceled' where run_id = ${runId} and status in ('queued', 'sending')${sendId ? db` or id = ${sendId}` : db``}`;
}

// A rep moving the lead along (or marking the CRM record not interested) ends the run quietly.
async function customStopReason(run: Run, stopOn: string[] | null = null) {
  const db = sql();
  const [l] = await db<{ status: string; existing_client: boolean; archived: boolean }[]>`
    select status, existing_client, archived from leads where ${run.lead_id ? db`id = ${run.lead_id}` : db`lower(email) = ${run.email.toLowerCase()}`} order by created_at desc limit 1`;
  if (l) {
    if (l.existing_client) return "Became a client";
    if ((stopOn ?? ["quote-requested", "quote-sent", "won", "existing-client", "not-qualified", "lost"]).includes(l.status)) return `Lead marked ${l.status.replace(/-/g, " ")}`;
  }
  const [c] = await db<{ stage: string }[]>`select stage from crm_people where key = ${run.email.toLowerCase()}`;
  if (c && ["not-interested", "customer"].includes(c.stage)) return `CRM stage ${c.stage.replace(/-/g, " ")}`;
  return null;
}

async function sendCustom(sendRow: { id: string; step: number; run_id: string }, run: Run & { status: string }) {
  const db = sql();
  const c = await getCustom(run.sequence);
  const step = c?.emails.find((x) => x.id === Number(sendRow.step));
  const finish = async (status: string, error: string | null = null) => {
    await db`update sequence_sends set status = ${status}, error = ${error}, sent_at = case when ${status} = 'sent' then now() else null end where id = ${sendRow.id}`;
    const [left] = await db`select 1 from sequence_sends where run_id = ${run.id} and status in ('queued', 'sending')`;
    if (!left) await db`update sequence_runs set status = 'completed', updated_at = now() where id = ${run.id} and status = 'active'`;
  };
  if (!c || !step) return finish("canceled", "Step removed from the sequence");
  const reason = await customStopReason(run, c.seq.stop_on);
  if (reason) return stopCustom(run.id, reason, sendRow.id);
  const ok = await sendCustomStep(run, c.seq, step, String(step.id));
  await finish(ok ? "sent" : "failed", ok ? null : "Mail not sent (check the mail settings)");
}

// Changing a step's day moves every queued copy of it to the new day, counted from each person's start date.
export async function retimeStep(stepId: number) {
  // Recompute from each person's start, then re-space every run that has this email queued.
  await sql()`update sequence_sends s set due_at = send_slot(greatest(now(), coalesce(r.start_at, r.created_at) + make_interval(days => t.day)))
    from sequence_runs r, sequence_steps t where s.run_id = r.id and t.id = ${stepId} and s.step = t.id and s.status = 'queued' and r.status = 'active'`;
  // Other queued emails in those runs go back to their own day first, so spacing starts clean.
  await sql()`update sequence_sends s set due_at = send_slot(greatest(now(), coalesce(r.start_at, r.created_at) + make_interval(days => t.day)))
    from sequence_runs r, sequence_steps t where s.run_id = r.id and s.step = t.id and s.status = 'queued' and r.status = 'active'
      and r.id in (select run_id from sequence_sends where step = ${stepId} and status = 'queued')`;
  await spaceRuns(stepId);
}
// A new email reaches people still in the sequence whose day for it hasn't passed yet.
export async function addStepToRuns(stepId: number) {
  await sql()`insert into sequence_sends (run_id, step, due_at)
    select r.id, t.id, send_slot(coalesce(r.start_at, r.created_at) + make_interval(days => t.day)) from sequence_runs r join sequence_steps t on t.sequence = r.sequence
    where t.id = ${stepId} and t.kind = 'email' and r.status = 'active' and coalesce(r.start_at, r.created_at) + make_interval(days => t.day) > now()`;
  await spaceRuns(stepId);
}
export async function removeStepFromRuns(stepId: number) {
  await sql()`update sequence_sends set status = 'canceled', error = 'Step removed from the sequence' where step = ${stepId} and status = 'queued'
    and run_id in (select r.id from sequence_runs r join sequence_steps t on t.sequence = r.sequence where t.id = ${stepId})`;
}


// Called for every website form submission once the lead is saved. Everyone who fills in a form is added to the
// current campaign for their group: employers (delivery companies included) to the employer campaign, clinics, TPAs,
// labs and testing businesses to the clinic campaign. Guidebook downloads and quote requests are added too and no
// longer end a run; a run ends when a rep moves the lead along (customStopReason). Not added: Quick Test orders
// (individuals), CPP members' leads, existing clients, closed leads, anyone unsubscribed, and anyone who has
// already been through that campaign.
export const CLINIC_CAMPAIGN = "clinic-guidebook-campaign";
const CLINIC_SEGMENTS = ["collection-site", "tpa", "laboratory", "drug-testing-business"];
export const campaignForSegment = (segment: string) => (segment === "employer" ? CAMPAIGN : CLINIC_SEGMENTS.includes(segment) ? CLINIC_CAMPAIGN : null);
// Delivery (DSPs and freight partners) and transportation employers get the transportation sequence instead of
// the employer guidebook campaign.
export const TRANSPORT_CAMPAIGN = "transportation-non-regulated";
export const TRANSPORT_INDUSTRIES = ["Delivery (DSP and AFP)", "Transportation and trucking"];
export async function campaignOnLead(lead: { type: string; segment: string; email: string; resource?: string }, leadId: string) {
  if (lead.type === "quick-test") return;
  let seq = campaignForSegment(lead.segment);
  if (seq === CAMPAIGN && TRANSPORT_INDUSTRIES.includes((await industryFor(lead.email, leadId)) ?? "")) seq = TRANSPORT_CAMPAIGN;
  if (!seq) return;
  const db = sql();
  const [l] = await db<{ id: string; email: string; first_name: string | null; last_name: string | null; company: string | null; owner: string; status: string; existing_client: boolean }[]>`
    select id, email, first_name, last_name, company, owner, status, existing_client from leads where id = ${leadId}`;
  if (!l || l.owner === "partner" || l.existing_client || ["won", "lost", "not-qualified", "existing-client"].includes(l.status)) return;
  const [before] = await db`select 1 from sequence_runs where lower(email) = ${l.email.toLowerCase()} and sequence = ${seq}`;
  if (before) return;
  const [member] = await db`select 1 from members where lower(email) = ${l.email.toLowerCase()}`;
  if (member) return;
  const [priority] = await db`select 1 from contact_imports where list = 'priority' and lower(email) = ${l.email.toLowerCase()}`;
  if (priority) return;
  const r = await startSequence(seq, l, null, false);
  if (r.ok) await db`insert into lead_events (lead_id, event, detail) values (${l.id}, 'sequence', ${`${r.name} started from a website form`})`.catch(() => {});
}

// One-time catch-up (2026-12-01): website leads who aren't in their group's campaign yet are added now.
export async function runLeadCatchUp() {
  const db = sql();
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = 'lead_catchup_2026_12_01' and value = 'pending' returning key`;
  if (!claim) return;
  const leads = await db<{ id: string; type: string; segment: string; email: string }[]>`
    select distinct on (lower(email)) id, type, segment, email from leads
    where email like '%@%' and type <> 'quick-test' and type <> 'manual' order by lower(email), created_at desc`;
  let n = 0;
  for (const l of leads) {
    const seq = campaignForSegment(l.segment);
    if (!seq) continue;
    const [before] = await db`select 1 from sequence_runs where lower(email) = ${l.email.toLowerCase()} and sequence = ${seq}`;
    if (before) continue;
    await campaignOnLead(l, l.id).catch((e) => console.error("[lead catch-up]", e));
    const [now] = await db`select 1 from sequence_runs where lower(email) = ${l.email.toLowerCase()} and sequence = ${seq}`;
    if (now) n++;
  }
  await db`update site_settings set value = ${`done: ${n} added`}, updated_at = now() where key = 'lead_catchup_2026_12_01'`;
  console.log(`[lead catch-up] ${n} website leads added to their campaign`);
}

// ---- Choosing who gets a sequence ----
export type RecipientFilters = { group?: string; industry?: string; state?: string; q?: string; source?: string };
export type Recipient = { key: string; email: string; name: string | null; company: string | null; state: string | null; lead_id: string | null; industry: string | null; groups: string[] };
// Everyone in the CRM who can get this sequence: has an email, isn't unsubscribed, hasn't had this sequence,
// isn't a client, CPP member or admin, isn't a lost or not-qualified lead, and isn't a CPP member's lead.
export async function recipientsFor(seq: string, f: RecipientFilters, limit = 10000) {
  const db = sql();
  const q = (f.q || "").trim().toLowerCase();
  const rows = await db<(Recipient & { total: number })[]>`
    with p as (
      select lower(c.email) as key, c.email, nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), '') as name, c.company, upper(c.state) as state, null::bigint as lead_id,
        case c.list when 'employers' then 'employer' when 'delivery' then 'employer' when 'clinics' then 'clinic' when 'fastest-labs' then 'clinic' when 'corrections' then 'corrections' when 'treatment' then 'treatment' when 'screening' then 'screening' else 'other' end as grp,
        'contact' as src, null::text as industry
      from contact_imports c where c.email like '%@%' and c.status <> 'ignored'
      union all
      select lower(l.email), l.email, nullif(trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), ''), l.company, upper(l.state), l.id,
        case when l.segment = 'employer' then 'employer' when l.segment in ('collection-site', 'tpa', 'laboratory', 'drug-testing-business') then 'clinic' when l.segment in ('corrections', 'treatment') then l.segment else 'other' end,
        'lead', l.industry
      from leads l where l.email like '%@%' and l.type <> 'quick-test'
    ),
    g as (
      select key, max(email) as email, max(name) as name, max(company) as company, max(state) as state, max(lead_id)::text as lead_id,
        coalesce(array_agg(distinct grp) filter (where grp <> 'other'), array['other']) as groups, array_agg(distinct src) as srcs, max(industry) as lead_industry
      from p group by key
    )
    select g.key, g.email, g.name, g.company, g.state, g.lead_id, g.groups, coalesce(cp.industry, g.lead_industry) as industry, count(*) over ()::int as total
    from g left join crm_people cp on cp.key = g.key
    where not exists (select 1 from email_suppressions s where s.email = g.key and s.audience in ('all', 'sequences'))
      and not exists (select 1 from sequence_runs r where lower(r.email) = g.key and r.sequence = ${seq})
      and not exists (select 1 from members m where lower(m.email) = g.key)
      and not exists (select 1 from contact_imports pc where pc.list = 'priority' and lower(pc.email) = g.key)
      and not exists (select 1 from leads l where lower(l.email) = g.key and (l.existing_client or l.owner = 'partner' or l.status in ('won', 'lost', 'not-qualified', 'existing-client')))
      and coalesce(cp.stage, 'new') not in ('customer', 'not-interested', 'cpp-member')
      and (${f.group || ""} = '' or ${f.group || ""} = any(g.groups))
      and (${f.source || ""} = '' or ${f.source || ""} = any(g.srcs))
      and (${f.state || ""} = '' or g.state = ${(f.state || "").toUpperCase()})
      and (${f.industry || ""} = '' or (${f.industry || ""} = 'unknown' and coalesce(cp.industry, g.lead_industry) is null) or coalesce(cp.industry, g.lead_industry) = ${f.industry || ""})
      and (${q} = '' or g.key like ${`%${q}%`} or lower(coalesce(g.name, '')) like ${`%${q}%`} or lower(coalesce(g.company, '')) like ${`%${q}%`})
    order by lower(coalesce(nullif(g.company, ''), g.name, g.key))
    limit ${limit}`;
  return { rows, total: rows[0]?.total ?? 0 };
}

// Starts the sequence for each person. start: when the first email goes out (now, or a date; sends go out at 1 PM Eastern on weekdays).
// perDay: at most this many new people start each day; the rest start on the following days. Every person's
// emails then follow the sequence's days from their own start.
export async function enrollPeople(seq: string, keys: string[], opts: { start: Date; perDay: number | null; by: Starter }) {
  const { rows } = await recipientsFor(seq, {}, 50000);
  const pick = new Set(keys.map((k) => k.toLowerCase()));
  // Random order, so batches mix companies instead of going down the alphabet.
  const people = rows.filter((r) => pick.has(r.key));
  for (let i = people.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [people[i], people[j]] = [people[j], people[i]]; }
  let n = 0;
  for (const [i, r] of people.entries()) {
    // Daily batches count weekdays only, so no batch is pushed onto Monday on top of Monday's own.
    const dayOffset = opts.perDay ? Math.floor(i / opts.perDay) : 0;
    const start = dayOffset ? nineAmEt(addWeekdays(opts.start, dayOffset)) : opts.start;
    const [first, ...rest] = (r.name || "").split(" ");
    const res = await startSequence(seq, { id: r.lead_id as never, email: r.email, first_name: first || null, last_name: rest.join(" ") || null, company: r.company }, opts.by, false, { dispatch: false, startAt: start });
    if (res.ok) {
      n++;
      if (r.lead_id) await sql()`insert into lead_events (lead_id, actor_id, actor_name, event, detail) values (${r.lead_id}, ${opts.by.id}, ${opts.by.name}, 'sequence', ${`${res.name} started${start > new Date(Date.now() + 60_000) ? ` (first email ${start.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })})` : ""}`})`.catch(() => {});
    }
  }
  void dispatchSequences(true).catch((e) => console.error("[sequences] dispatch", e));
  const days = opts.perDay ? Math.ceil(people.length / opts.perDay) : 1;
  return { started: n, days };
}
// One email a day at most: when a weekend move stacks two emails on the same date, the later one moves to the
// next weekday (and so on down the line). Runs after any schedule change.
export async function spaceRun(runId: string) {
  const db = sql();
  const rows = await db<{ id: string; due_at: Date }[]>`select id, due_at from sequence_sends where run_id = ${runId} and status = 'queued' order by due_at, step`;
  const [last] = await db<{ sent_at: Date | null }[]>`select max(sent_at) as sent_at from sequence_sends where run_id = ${runId} and status = 'sent'`;
  const etDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  let prev = last?.sent_at ? etDay(new Date(last.sent_at)) : "";
  for (const r of rows) {
    let d = new Date(r.due_at);
    while (isWeekendEt(d) || (prev && etDay(d) <= prev)) d = atEt(new Date(d.getTime() + 86_400_000), 13);
    if (d.getTime() !== new Date(r.due_at).getTime()) await db`update sequence_sends set due_at = ${d} where id = ${r.id}`;
    prev = etDay(d);
  }
}
async function spaceRuns(stepId: number) {
  const runs = await sql()<{ id: string }[]>`select distinct run_id as id from sequence_sends where step = ${stepId} and status = 'queued'`;
  for (const r of runs) await spaceRun(r.id);
}

// Weekdays only: Saturday and Sunday (Eastern) don't count.
const isWeekendEt = (d: Date) => ["Sat", "Sun"].includes(d.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" }));
function addWeekdays(from: Date, n: number) {
  let d = new Date(from);
  while (isWeekendEt(d)) d = new Date(d.getTime() + 86_400_000);
  for (let k = 0; k < n; ) { d = new Date(d.getTime() + 86_400_000); if (!isWeekendEt(d)) k++; }
  return d;
}
// A given hour, Eastern time, on the given calendar day.
export function atEt(d: Date, hour: number) {
  const day = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const hh = String(hour).padStart(2, "0");
  for (const off of ["-05:00", "-04:00"]) {
    const t = new Date(`${day}T${hh}:00:00${off}`);
    if (Number(t.toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" })) === hour) return t;
  }
  return new Date(`${day}T${String(hour + 5).padStart(2, "0")}:00:00Z`);
}
// Start dates: emails go out at 1 PM Eastern.
export const nineAmEt = (d: Date) => atEt(d, 13);

export type CustomRun = { id: string; email: string; name: string | null; company: string | null; lead_id: string | null; status: string; exit_reason: string | null; start_at: Date; sent: number; next_due: Date | null; starter: string | null };
export async function runsFor(seq: string, status: string) {
  return sql()<CustomRun[]>`
    select r.id, r.email, r.name, r.company, r.lead_id, r.status, r.exit_reason, coalesce(r.start_at, r.created_at) as start_at, m.name as starter,
      (select count(*)::int from sequence_sends s where s.run_id = r.id and s.status = 'sent') as sent,
      (select min(due_at) from sequence_sends s where s.run_id = r.id and s.status = 'queued') as next_due
    from sequence_runs r left join members m on m.id = r.started_by
    where r.sequence = ${seq} and (${status} = '' or r.status = ${status})
    order by coalesce(r.start_at, r.created_at) desc limit 500`;
}

// ---- Analytics for one editable sequence ----
// Per email: sent, delivered, opened, clicked, bounced (SendGrid events). Per person: how their run ended.
export async function customStats(slug: string) {
  const db = sql();
  const [perStep, outcomes, links, clickers, unsub] = await Promise.all([
    db<{ step: number; sent: number; failed: number; delivered: number; opened: number; clicked: number; bounced: number; spam: number }[]>`
      select s.step, count(*) filter (where s.status = 'sent')::int as sent, count(*) filter (where s.status = 'failed')::int as failed,
        count(*) filter (where s.status = 'sent' and exists (select 1 from email_events e where e.sequence_run = r.id and (e.step = s.step or (e.step is null and s.step = (select s2.step from sequence_sends s2 where s2.run_id = r.id and s2.status = 'sent' order by s2.sent_at limit 1))) and e.event = 'delivered'))::int as delivered,
        count(*) filter (where s.status = 'sent' and exists (select 1 from email_events e where e.sequence_run = r.id and (e.step = s.step or (e.step is null and s.step = (select s2.step from sequence_sends s2 where s2.run_id = r.id and s2.status = 'sent' order by s2.sent_at limit 1))) and e.event = 'open'))::int as opened,
        count(*) filter (where s.status = 'sent' and exists (select 1 from email_events e where e.sequence_run = r.id and (e.step = s.step or (e.step is null and s.step = (select s2.step from sequence_sends s2 where s2.run_id = r.id and s2.status = 'sent' order by s2.sent_at limit 1))) and e.event = 'click'))::int as clicked,
        count(*) filter (where s.status = 'sent' and exists (select 1 from email_events e where e.sequence_run = r.id and (e.step = s.step or (e.step is null and s.step = (select s2.step from sequence_sends s2 where s2.run_id = r.id and s2.status = 'sent' order by s2.sent_at limit 1))) and e.event in ('bounce', 'dropped')))::int as bounced,
        count(*) filter (where s.status = 'sent' and exists (select 1 from email_events e where e.sequence_run = r.id and (e.step = s.step or (e.step is null and s.step = (select s2.step from sequence_sends s2 where s2.run_id = r.id and s2.status = 'sent' order by s2.sent_at limit 1))) and e.event = 'spamreport'))::int as spam
      from sequence_sends s join sequence_runs r on r.id = s.run_id where r.sequence = ${slug} group by s.step`.catch(() => []),
    db<{ status: string; exit_reason: string | null; n: number }[]>`
      select status, exit_reason, count(*)::int as n from sequence_runs where sequence = ${slug} group by status, exit_reason order by n desc`,
    db<{ url: string; people: number; clicks: number }[]>`
      select regexp_replace(e.url, '[?#].*$', '') as url, count(distinct lower(e.email))::int as people, count(*)::int as clicks
      from email_events e join sequence_runs r on r.id = e.sequence_run where r.sequence = ${slug} and e.event = 'click' and e.url is not null
      group by 1 order by people desc, clicks desc limit 12`.catch(() => []),
    db<{ email: string; name: string | null; company: string | null; lead_id: string | null; clicks: number; last: Date }[]>`
      select lower(e.email) as email, max(r.name) as name, max(r.company) as company, max(r.lead_id)::text as lead_id, count(*)::int as clicks, max(e.ts) as last
      from email_events e join sequence_runs r on r.id = e.sequence_run where r.sequence = ${slug} and e.event = 'click'
      group by lower(e.email) order by max(e.ts) desc limit 50`.catch(() => []),
    db<{ n: number }[]>`select count(*)::int as n from sequence_runs where sequence = ${slug} and status = 'unsubscribed'`,
  ]);
  return { perStep, outcomes, links, clickers, unsubscribed: unsub[0]?.n ?? 0 };
}

// Pause stops every send in the sequence. Resume pushes each person's remaining emails back by however long the
// sequence was paused, so their spacing stays the same and nothing piles up on the first day back.
export async function setPaused(slug: string, paused: boolean) {
  const db = sql();
  if (paused) { await db`update email_sequences set paused = true, paused_at = now(), updated_at = now() where slug = ${slug} and not paused`; return; }
  const [seq] = await db<{ paused_at: Date | null }[]>`select paused_at from email_sequences where slug = ${slug} and paused`;
  if (!seq) return;
  await db`update sequence_sends s set due_at = send_slot(s.due_at + (now() - ${seq.paused_at ?? new Date()}::timestamptz))
    from sequence_runs r where r.id = s.run_id and r.sequence = ${slug} and r.status = 'active' and s.status = 'queued'`;
  await db`update sequence_runs set start_at = start_at + (now() - ${seq.paused_at ?? new Date()}::timestamptz) where sequence = ${slug} and status = 'active' and start_at > ${seq.paused_at ?? new Date()}`;
  await db`update email_sequences set paused = false, paused_at = null, updated_at = now() where slug = ${slug}`;
  const runs = await db<{ id: string }[]>`select id from sequence_runs where sequence = ${slug} and status = 'active'`;
  for (const r of runs) await spaceRun(r.id);
}

// One-time restart (2026-12-01): after the ZeroBounce cleanup, everyone eligible who hasn't received an email yet
// is enrolled in random order, starting 1 PM Eastern today. People already mid-sequence keep their schedule.
// Migration 095 sets the flag; the first instance to claim it does the work.
export async function runSequenceRestart() {
  const db = sql();
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = 'sequence_restart_2026_12_01' and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const [by] = await db<Starter[]>`select id, name, email, null::text as clinic, role from members where superadmin order by created_at limit 1`;
    const start = nineAmEt(new Date());
    const out: string[] = [];
    for (const [seq, group, perDay] of [["employer-campaign", "employer", 250], ["clinic-guidebook-campaign", "clinic", 150]] as const) {
      const { rows } = await recipientsFor(seq, { group }, 50000);
      const r = await enrollPeople(seq, rows.map((x) => x.key), { start, perDay, by });
      out.push(`${seq}: ${r.started} enrolled over ${r.days} weekdays`);
    }
    await db`update site_settings set value = ${"done: " + out.join("; ")}, updated_at = now() where key = 'sequence_restart_2026_12_01'`;
    console.log("[sequence restart]", out.join("; "));
  } catch (e) {
    console.error("[sequence restart] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = 'sequence_restart_2026_12_01'`;
  }
}

// One-time: new clinic contacts from the DOA clinics file (migration 107) join the clinic campaign,
// 150 new people a weekday starting the next weekday. The daily send cap still applies.
export async function runClinicBatchEnroll() {
  const db = sql();
  const key = "clinic_batch_doa_2026_12_04";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const [by] = await db<Starter[]>`select id, name, email, null::text as clinic, role from members where superadmin order by created_at limit 1`;
    const people = await db<{ key: string }[]>`select lower(email) as key from contact_imports
      where batch = 'DOA clinics, ZeroBounce cleaned (2026-12-04)' and list = 'clinics' and status = 'assigned' and email like '%@%'`;
    const r = await enrollPeople(CLINIC_CAMPAIGN, people.map((p) => p.key), { start: nineAmEt(addWeekdays(new Date(), 1)), perDay: 150, by });
    if (people.length && !r.started) throw new Error(`none of ${people.length} could start (is the clinic campaign set up?)`);
    await db`update site_settings set value = ${`done: ${r.started} enrolled over ${r.days} weekdays`}, updated_at = now() where key = ${key}`;
    console.log(`[clinic batch] ${r.started} DOA clinic contacts enrolled over ${r.days} weekdays`);
  } catch (e) {
    console.error("[clinic batch] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}

// One-time (2026-12-09): DSPs, freight partners and transportation employers move to the transportation sequence.
// Their active employer guidebook runs are stopped so nobody gets both, then they are enrolled 250 a weekday
// starting the next weekday. Migration 114 sets the flag.
export async function runTransportAssign() {
  const db = sql();
  const key = "transport_assign_2026_12_09";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const [exists] = await db`select 1 from sequence_steps where sequence = ${TRANSPORT_CAMPAIGN} and kind = 'email'`;
    if (!exists) throw new Error("the transportation sequence has no emails");
    const [by] = await db<Starter[]>`select id, name, email, null::text as clinic, role from members where superadmin order by created_at limit 1`;
    const keys = new Set<string>();
    for (const industry of TRANSPORT_INDUSTRIES) {
      const { rows } = await recipientsFor(TRANSPORT_CAMPAIGN, { industry }, 50000);
      for (const r of rows) keys.add(r.key);
    }
    const list = [...keys];
    const runs = await db<{ id: string }[]>`select id from sequence_runs where sequence = ${CAMPAIGN} and status = 'active' and lower(email) = any(${list})`;
    for (const r of runs) await stopSequence(r.id);
    const r = await enrollPeople(TRANSPORT_CAMPAIGN, list, { start: nineAmEt(addWeekdays(new Date(), 1)), perDay: 250, by });
    if (list.length && !r.started) throw new Error(`none of ${list.length} could start`);
    const msg = `done: ${r.started} enrolled over ${r.days} weekdays; ${runs.length} employer campaign runs stopped`;
    await db`update site_settings set value = ${msg}, updated_at = now() where key = ${key}`;
    console.log(`[transport assign] ${msg}`);
  } catch (e) {
    console.error("[transport assign] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}

// One-time (2026-12-09): the transportation sequence starts today for everyone not yet emailed. Their schedules
// shift so the first email is due today at 1 PM Eastern; the sequence's own daily cap (transportCapFor) then paces
// them: 150 today, 450 a weekday to day 30, 750 to day 60. Migration 115 sets the flag.
export async function runTransportStartToday() {
  const db = sql();
  const key = "transport_start_2026_12_09";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const today = atEt(new Date(), 13);
    const runs = await db<{ run_id: string }[]>`
      with d as (select s.run_id, min(s.due_at) as first_due from sequence_sends s join sequence_runs r on r.id = s.run_id
        where r.sequence = ${TRANSPORT_CAMPAIGN} and r.status = 'active' and s.status = 'queued'
          and not exists (select 1 from sequence_sends p where p.run_id = s.run_id and p.status in ('sent', 'sending'))
        group by s.run_id)
      update sequence_sends s set due_at = s.due_at + (${today}::timestamptz - d.first_due)
      from d where s.run_id = d.run_id and s.status = 'queued' returning s.run_id`;
    const ids = [...new Set(runs.map((r) => r.run_id))];
    if (ids.length) await db`update sequence_runs set start_at = ${today}, updated_at = now() where id = any(${ids})`;
    for (const id of ids) await spaceRun(id);
    const msg = `done: ${ids.length} people due from today`;
    await db`update site_settings set value = ${msg}, updated_at = now() where key = ${key}`;
    console.log(`[transport start] ${msg}`);
    void dispatchSequences(true).catch((e) => console.error("[sequences] dispatch", e));
  } catch (e) {
    console.error("[transport start] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}

// One-time (2026-12-14): every lead whose email is an existing client (on any lead, or CRM stage Customer) is
// tagged too, so earlier duplicates and later submissions drop off the Leads page. Migration 132 sets the flag.
export async function runExistingClientBackfill() {
  const db = sql();
  const key = "existing_client_backfill_2026_12_14";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const rows = await db<{ id: string; email: string; company: string | null }[]>`
      update leads l set existing_client = true, status = 'existing-client', updated_at = now()
      where not l.existing_client and (
        exists (select 1 from leads o where lower(o.email) = lower(l.email) and o.existing_client and o.id <> l.id)
        or exists (select 1 from crm_people p where p.key = lower(l.email) and p.stage = 'customer'))
      returning l.id, l.email, l.company`;
    for (const r of rows) await db`insert into lead_events (lead_id, event, detail) values (${r.id}, 'existing-client', 'Tagged as an existing client: this email is already an existing client')`;
    const msg = `done: ${rows.length} leads tagged`;
    await db`update site_settings set value = ${msg}, updated_at = now() where key = ${key}`;
    console.log(`[existing clients] ${msg}${rows.length ? `: ${rows.slice(0, 40).map((r) => r.company || r.email).join("; ")}` : ""}`);
  } catch (e) {
    console.error("[existing clients] backfill failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}

// One-time read-only diagnostic (2026-12-14): why Fastest Labs leads still show on the Leads page.
export async function runFlClientCheck() {
  const db = sql();
  const key = "fl_client_check_2026_12_14";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const rows = await db<{ id: string; email: string; company: string | null; status: string; owner: string; type: string; created_at: Date; tagged: number; untagged: number; last_status: string | null; domain_tagged: number }[]>`
      select l.id, l.email, l.company, l.status, l.owner, l.type, l.created_at,
        (select count(*)::int from lead_events e where e.lead_id = l.id and e.event = 'existing-client') as tagged,
        (select count(*)::int from lead_events e where e.lead_id = l.id and e.event = 'prospect') as untagged,
        (select e.detail from lead_events e where e.lead_id = l.id and e.event = 'status' order by e.created_at desc limit 1) as last_status,
        (select count(*)::int from leads o where o.existing_client and split_part(lower(o.email), '@', 2) = split_part(lower(l.email), '@', 2)) as domain_tagged
      from leads l
      where not l.archived and not l.existing_client and l.status <> 'not-qualified'
        and (lower(l.email) like '%fastestlabs.com' or lower(coalesce(l.company, '')) like '%fastest lab%')
      order by l.created_at desc`;
    const [t] = await db<{ n: number }[]>`select count(*)::int as n from leads where existing_client and (lower(email) like '%fastestlabs.com' or lower(coalesce(company, '')) like '%fastest lab%')`;
    console.log(`[fl check] ${rows.length} Fastest Labs leads on the Leads page; ${t.n} Fastest Labs leads tagged as existing clients`);
    for (const r of rows.slice(0, 80)) console.log(`[fl check] #${r.id} ${r.company || ""} <${r.email}> ${r.type} ${r.owner} ${r.status} created ${r.created_at.toISOString().slice(0, 10)} tagEvents=${r.tagged} untagEvents=${r.untagged} lastStatus=${r.last_status || "-"} sameDomainTagged=${r.domain_tagged}`);
    await db`update site_settings set value = 'done', updated_at = now() where key = ${key}`;
  } catch (e) {
    console.error("[fl check] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}

// One-time (2026-12-14): tag leads from @fastestlabs.com and CPP member emails as existing clients (migration 134).
export async function runFlCppClientTag() {
  const db = sql();
  const key = "existing_client_fl_cpp_2026_12_14";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const rows = await db<{ id: string; email: string; company: string | null }[]>`
      update leads l set existing_client = true, status = 'existing-client', updated_at = now()
      where not l.existing_client and lead_email_is_client(l.email) returning l.id, l.email, l.company`;
    for (const r of rows) await db`insert into lead_events (lead_id, event, detail) values (${r.id}, 'existing-client', 'Tagged as an existing client: Fastest Labs or CPP member email')`;
    const msg = `done: ${rows.length} leads tagged`;
    await db`update site_settings set value = ${msg}, updated_at = now() where key = ${key}`;
    console.log(`[existing clients] FL/CPP ${msg}${rows.length ? `: ${rows.map((r) => `#${r.id} ${r.company || ""} <${r.email}>`).join("; ")}` : ""}`);
  } catch (e) {
    console.error("[existing clients] FL/CPP tagging failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}
