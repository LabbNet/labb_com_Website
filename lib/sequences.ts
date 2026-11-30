import "server-only";
import { sql } from "@/lib/db";
import { esc, sendMail } from "@/lib/mail";
import { listFooter, oneClickUrl, toText, unsubUrl } from "@/lib/broadcast";
import { getResource } from "@/lib/resources";
import { site } from "@/lib/site";
import { linkToken, tagLinks } from "@/lib/visitors";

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
  { id: "employer-campaign", audience: "employer", cpp: false, name: "Employer guidebook campaign", title: "Employer guidebook campaign (from James, 5 emails over 18 days)" },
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
export const isSequence = (id: string) => SEQUENCES.some((s) => s.id === id);
export const sequenceName = (id: string) => SEQUENCES.find((s) => s.id === id)?.name ?? id;

// Day each email goes out, counted from the start. Steps 1 to 3 are the guidebook's articles.
export const STEP_DAYS = [0, 3, 7, 12, 18];
export const STEP_LABELS = ["The guidebook", "Article 1", "Article 2", "Article 3", "Next steps"];
export const CAMPAIGN_LABELS = ["Plan or habit", "Screen vs. confirmed result", "Background screening", "In-office or clinic", "Train and certify"];
export const stepLabels = (seq: string) => (seq === CAMPAIGN ? CAMPAIGN_LABELS : STEP_LABELS);

type Starter = { id: string; name: string; email: string; clinic: string | null; role: string };
type LeadLite = { id: string; email: string; first_name: string | null; last_name: string | null; company: string | null };

export async function startSequence(seq: string, lead: LeadLite, by: Starter | null, asPartner: boolean, opts: { dispatch?: boolean } = {}) {
  const def = SEQUENCES.find((s) => s.id === seq);
  if (!def) return { ok: false as const, error: "Choose a guidebook sequence." };
  if (asPartner && (!def.cpp || !by)) return { ok: false as const, error: "That sequence isn't available to CPP members." };
  const db = sql();
  const email = lead.email.toLowerCase();
  const [sup] = await db`select 1 from email_suppressions where email = ${email} and audience in ('sequences', 'all')`;
  if (sup) return { ok: false as const, error: `${email} is on the do-not-send list or unsubscribed from guidebook emails.` };
  const [dup] = await db`select 1 from sequence_runs where lower(email) = ${email} and sequence = ${seq} and status = 'active'`;
  if (dup) return { ok: false as const, error: `The ${def.name} sequence is already running for ${email}.` };
  const name = [lead.first_name, lead.last_name].filter(Boolean).join(" ") || null;
  const [run] = await db<{ id: string }[]>`
    insert into sequence_runs (sequence, lead_id, email, name, company, started_by, partner_id)
    values (${seq}, ${lead.id}, ${email}, ${name}, ${lead.company}, ${by?.id ?? null}, ${asPartner && by ? by.id : null}) returning id`;
  for (const [step, days] of STEP_DAYS.entries()) {
    await db`insert into sequence_sends (run_id, step, due_at) values (${run.id}, ${step}, now() + make_interval(days => ${days}))`;
  }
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
  partner_id: string | null; starter_name: string | null; sent: number; next_due: Date | null;
};
export async function runsForLeads(leadIds: string[]) {
  if (!leadIds.length) return [];
  return sql()<RunRow[]>`
    select r.id, r.sequence, r.lead_id, r.email, r.status, r.created_at, r.partner_id, m.name as starter_name,
      (select count(*)::int from sequence_sends s where s.run_id = r.id and s.status = 'sent') as sent,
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
  if (run.sequence === CAMPAIGN) return composeCampaign(run, step);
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
  const [run] = await db<(Run & { status: string })[]>`select r.id, r.sequence, r.email, r.name, r.company, r.partner_id, r.status, r.lead_id, l.industry from sequence_runs r left join leads l on l.id = r.lead_id where r.id = ${s.run_id}`;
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
  if (run.sequence === CAMPAIGN && s.step > 0) {
    const reason = await campaignStopReason(run);
    if (reason) return stopCampaign(run.id, reason, s.id);
  }
  const [partner] = run.partner_id
    ? await db<Partner[]>`select name, email, clinic, phone from members where id = ${run.partner_id}`
    : [null];
  const msg = await compose(run, s.step, partner ?? null);
  if (!msg) return done("canceled", "No article for this step");
  const html = tagLinks(wrap(msg.subject, msg.body, unsubUrl(run.email, "sequences"), msg.preheader, run.sequence === CAMPAIGN ? CAMPAIGN_WHY : undefined), linkToken(run.email));
  const ok = await sendMail(run.email, msg.subject, html, toText(html), {
    replyTo: partner?.email || "info@labb.com",
    ...(run.sequence === CAMPAIGN ? { from: CAMPAIGN_FROM } : {}),
    ...(partner ? { from: `${(partner.clinic || partner.name).replace(/[<>"]/g, "")} via Labb <info@mail.labb.com>` } : {}),
    headers: { "List-Unsubscribe": `<${oneClickUrl(run.email, "sequences")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    track: { sequence_run: String(run.id), step: String(s.step) },
  });
  await done(ok ? "sent" : "failed", ok ? null : "Mail not sent (check the mail settings)");
}

// Sends every sequence email whose day has come. Called alongside scheduled social posts.
export async function dispatchSequences(force = false) {
  void force;
  const due = await sql()<{ id: string }[]>`select id from sequence_sends where status = 'queued' and due_at <= now() order by due_at limit 50`;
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
  const run: Run = { id: "0", sequence: seq, email: "preview@example.com", name: "Alex Sample", company: "Sample Co", partner_id: null, industry: industry ?? "Construction" };
  const out: { step: number; day: number; subject: string; preheader?: string; html: string }[] = [];
  for (const [step, day] of STEP_DAYS.entries()) {
    const m = await compose(run, step, asPartner);
    if (m) out.push({ step, day, subject: m.subject, preheader: m.preheader, html: wrap(m.subject, m.body, "#", m.preheader, seq === CAMPAIGN ? CAMPAIGN_WHY : undefined) });
  }
  if (seq === CAMPAIGN) {
    for (const kind of ["download", "quote"] as const) {
      const m = campaignThanks(run, kind);
      out.push({ step: 10 + (kind === "quote" ? 1 : 0), day: -1, subject: m.subject, html: wrap(m.subject, m.body, "#", undefined, CAMPAIGN_WHY) });
    }
  }
  return out;
}


// ---- Employer guidebook campaign ----
// Five emails from James over 18 days, each giving an employer one reason to get their industry guidebook.
// It ends early when the contact downloads a guidebook or asks for a quote (they get a short thank-you instead),
// or when a rep moves the lead along. It can start on its own for new employer leads (setting below).
const CAMPAIGN_FROM = "James Ramsey, Labb <info@mail.labb.com>";
const CAMPAIGN_WHY = "You're receiving this because you contacted Labb about workplace drug testing or screening.";
export const CAMPAIGN_AUTO_KEY = "employer_campaign_auto";

type Route = { slug: string; label: string | null };
// Industry routing: the lead's industry picks the guidebook; anyone else gets the general Employers Guidebook.
export function campaignRoute(industry: string | null | undefined): Route {
  const i = String(industry || "").toLowerCase();
  if (/construct/.test(i)) return { slug: "construction-screening-guidebook", label: "construction" };
  if (/manufactur/.test(i)) return { slug: "manufacturing-screening-guidebook", label: "manufacturing" };
  if (/logistic|warehous|supply|freight|transport|trucking|distribution/.test(i)) return { slug: "logistics-screening-guidebook", label: "logistics and warehousing" };
  if (/health|medical|hospital|nursing/.test(i)) return { slug: "healthcare-screening-guidebook", label: "healthcare" };
  if (/hospitality|hotel|restaurant|food service/.test(i)) return { slug: "hospitality-screening-guidebook", label: "hospitality" };
  return { slug: "employers-guidebook", label: null };
}

const p = (html: string) => `<p>${html}</p>`;
const ul = (items: string[]) => `<ul style="padding-left:20px;margin:0 0 16px">${items.map((x) => `<li style="margin-bottom:6px">${x}</li>`).join("")}</ul>`;
const ol = (items: string[]) => `<ol style="padding-left:20px;margin:0 0 16px">${items.map((x) => `<li style="margin-bottom:6px">${x}</li>`).join("")}</ol>`;
const jamesSign = `<p>James Ramsey<br>CEO, Labb<br><a href="mailto:info@labb.com" style="color:#CF743C">info@labb.com</a></p>`;

function campaignParts(run: Run, step: number) {
  const r = campaignRoute(run.industry);
  const ind = r.label; // null: no industry edition
  const guideUrl = link(`/resources/${r.slug}`, CAMPAIGN, step);
  const getIt = button(guideUrl, ind ? `Get the ${ind} guidebook` : "Get the Employers Guidebook");
  const first = run.name?.split(" ")[0];
  const hi = p(first ? `Hi ${esc(first)},` : "Hello,");
  return { r, ind, guideUrl, getIt, hi, employers: ind ? `${ind} employers` : "employers" };
}

function composeCampaign(run: Run, step: number) {
  const { ind, getIt, hi, employers } = campaignParts(run, step);
  const E = esc(employers);
  if (step === 0) return {
    subject: "Is your drug testing program a plan or a habit?",
    preheader: `A free guidebook built for ${employers}.`,
    body: hi + p("Most employers didn't design their drug testing program. They inherited it. Someone picked a test, someone picked a clinic, and the process has run the same way ever since.")
      + p("That works until it doesn't: a disputed result, a failed audit, a positive nobody knows how to handle, or a new hire who should never have made it past screening.")
      + p(`We wrote a guidebook for ${E} to fix that. It's free, and it covers:`)
      + ul(["How rapid tests work and what a result actually means", "Testing in-office versus at the clinic, and when each makes sense", "What happens after a non-negative result (lab confirmation and the MRO)", "Running drug and background screening as one program", "Best practices for collections, privacy and communicating results"])
      + p("It's written for the people who run the program day to day, not for lawyers or lab scientists.") + getIt
      + p("Over the next few emails I'll walk through the parts of the guidebook that cause employers the most trouble.") + jamesSign,
  };
  if (step === 1) return {
    subject: "The most expensive mistake in workplace testing",
    preheader: "Why acting on an unconfirmed screen backfires.",
    body: hi + p("Here's the mistake we see most: an employer treats a non-negative rapid screen as a positive and acts on it before the result is confirmed.")
      + p("A rapid test is a screen. A screen tells you a sample needs a closer look. It does not tell you an employee used drugs. Prescriptions, timing and how the test was read all affect what that line means.")
      + p("The defensible process looks like this:")
      + ol(["The specimen is sealed and secured per the product guidelines", "It ships to the lab for confirmation testing", "A Medical Review Officer (MRO) reviews the confirmed result, including any valid prescriptions", "Only then does the employer get a final, verified result to act on"])
      + p("Skip a step and you're making an employment decision on an unconfirmed screen. That's where disputes, grievances and lawsuits start. It's also where costs pile up when nobody understands which results need to go to the lab.")
      + p("The guidebook walks through screen versus confirm, the MRO process, and how to talk to an employee while a result is pending.") + getIt + jamesSign,
  };
  if (step === 2) return {
    subject: "A clean drug test doesn't mean a safe hire",
    preheader: "How to run drug and background screening as one program.",
    body: hi + p("A negative drug test tells you about one thing on one day. It tells you nothing about a candidate's driving record, prior convictions relevant to the job, or whether they are who they say they are.")
      + p("Most employers run drug testing and background checks as two separate processes, with two vendors, two sets of paperwork and nobody owning the whole picture. Gaps show up between them.")
      + p("Background checks also come with rules employers often don't know they're breaking. Federal law sets requirements for how you disclose a check, get the candidate's authorization, and handle an adverse decision. Many states and cities add their own.")
      + p("The guidebook covers:")
      + ul(["How drug and background screening fit together in one hiring process", "The steps required before, during and after a background check", "Where employers most often get the process wrong", "What to look for in a screening partner"])
      + getIt + `<p style="color:#5f6a74;font-size:14px">The guidebook is an educational resource, not legal advice. Check state and local requirements with your counsel.</p>` + jamesSign,
  };
  if (step === 3) return {
    subject: "Should you bring drug testing in-house?",
    preheader: "The honest tradeoffs, and the part nobody talks about.",
    body: hi + p(`More ${E} are testing in-office instead of sending every applicant to a clinic. Faster hiring, no lost shifts, no waiting days on a result. But in-house testing only works if it's set up right.`)
      + p(`The question we get most is "Can my staff read these tests?" The bigger question is whether they can read them without bias.`)
      + p("A rapid test result is a line on a strip. When a person reads it, what they already believe can tip the call:")
      + ul(["An employee mentions a medication, and the reader expects a positive", "A supervisor likes the employee and doesn't want them to lose the job", "A faint line gets called differently depending on who's holding the cup"])
      + p("None of that requires bad intent. It's human nature, and it's hard to defend when a result is challenged.")
      + p("The guidebook covers when in-house testing makes sense, what a compliant in-office setup looks like, and the difference between reading tests by eye and using a digital reader that captures the test image and documents every result the same way, every time.")
      + getIt + jamesSign,
  };
  return {
    subject: "Last one: put your program in writing",
    preheader: "A guidebook, a certification, and a partner if you want one.",
    body: hi + p("This is the last email in this series, so I'll keep it short.")
      + p("The employers with the fewest testing problems have three things in common:")
      + ol(["A written process everyone follows", "Trained people running collections and handling results", "A partner they can call when something goes sideways"])
      + p(`The ${ind ? `${esc(ind)} guidebook` : "Employers Guidebook"} gives you the first. It's free and you can download it today.`)
      + p("For the second, every Labb guidebook has a matching certification. Your team reads the guidebook, takes the exam online, and earns a certification that shows your program is run by trained staff. That matters when a result is ever questioned.")
      + p(`For the third, Labb and our channel partners work with employers that test in-office or at the clinic. If you want help setting up or cleaning up your program, reply to this email or <a href="${link("/get-a-quote", CAMPAIGN, step)}" style="color:#CF743C">request a quote on labb.com</a>.`)
      + getIt + p("Thanks for reading,") + jamesSign,
  };
}

// Sent once in place of the rest of the campaign when the contact downloads a guidebook or asks for a quote.
function campaignThanks(run: Run, kind: "download" | "quote") {
  const { ind, guideUrl, hi } = campaignParts(run, 9);
  const name = ind ? `${esc(ind)} guidebook` : "Employers Guidebook";
  return kind === "download"
    ? { subject: "Thanks for getting the guidebook",
        body: hi + p(`Thanks for downloading the ${name}. Here's the link again so it's easy to find: the page always has the current edition.`) + button(guideUrl, "Open the guidebook")
          + p("I'll stop the emails here. If you want help setting up or cleaning up your program, just reply.") + jamesSign }
    : { subject: "Thanks for your quote request",
        body: hi + p("Thanks for requesting a quote. Someone from Labb will be in touch shortly.")
          + p(`While you wait, the ${name} is worth a look. It covers how results get confirmed, testing in-office versus at the clinic, and running drug and background screening as one program.`) + button(guideUrl, "Get the guidebook") + jamesSign };
}

async function stopCampaign(runId: string, reason: string, sendId?: string) {
  const db = sql();
  await db`update sequence_runs set status = 'converted', exit_reason = ${reason}, updated_at = now() where id = ${runId} and status = 'active'`;
  await db`update sequence_sends set status = 'canceled' where run_id = ${runId} and status in ('queued', 'sending')${sendId ? db` or id = ${sendId}` : db``}`;
}

// A rep moving the lead along ends the campaign quietly.
async function campaignStopReason(run: Run) {
  if (!run.lead_id) return null;
  const [l] = await sql()<{ status: string; existing_client: boolean; archived: boolean }[]>`select status, existing_client, archived from leads where id = ${run.lead_id}`;
  if (!l) return null;
  if (l.existing_client || l.archived) return "Lead became a client or was archived";
  if (["quote-requested", "quote-sent", "won", "existing-client", "not-qualified", "lost"].includes(l.status)) return `Lead marked ${l.status.replace(/-/g, " ")}`;
  return null;
}

const QUOTE_TYPES = ["quote", "software-quote", "sample"];
const NO_ENROLL_TYPES = ["handbook", "newsletter", "quick-test", "certification-waitlist", "cpp-application", ...QUOTE_TYPES];

// Called for every website form submission once the lead is saved.
export async function campaignOnLead(lead: { type: string; segment: string; email: string; resource?: string; firstName?: string; lastName?: string; company?: string }, leadId: string) {
  const email = lead.email.toLowerCase();
  const db = sql();
  const kind = lead.type === "handbook" && !String(lead.resource || "").startsWith("Drug Profile") ? "download" : QUOTE_TYPES.includes(lead.type) ? "quote" : null;
  if (kind) {
    const [run] = await db<(Run & { status: string })[]>`
      select r.id, r.sequence, r.email, r.name, r.company, r.partner_id, r.status, r.lead_id, l.industry from sequence_runs r left join leads l on l.id = r.lead_id
      where lower(r.email) = ${email} and r.sequence = ${CAMPAIGN} and r.status = 'active' limit 1`;
    if (!run) return;
    await stopCampaign(run.id, kind === "download" ? "Downloaded a guidebook" : "Requested a quote");
    const [sup] = await db`select 1 from email_suppressions where email = ${email} and audience in ('sequences', 'all')`;
    if (sup) return;
    const m = campaignThanks(run, kind);
    const html = tagLinks(wrap(m.subject, m.body, unsubUrl(run.email, "sequences"), undefined, CAMPAIGN_WHY), linkToken(run.email));
    await sendMail(run.email, m.subject, html, toText(html), { replyTo: "info@labb.com", from: CAMPAIGN_FROM,
      headers: { "List-Unsubscribe": `<${oneClickUrl(run.email, "sequences")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, track: { sequence_run: String(run.id), step: "thanks" } });
    await db`insert into lead_events (lead_id, event, detail) values (${run.lead_id ?? leadId}, 'sequence', ${`Employer guidebook campaign ended: ${kind === "download" ? "downloaded a guidebook" : "requested a quote"}. Thank-you email sent.`})`.catch(() => {});
    return;
  }
  // Automatic start for new employer leads, when switched on.
  if (lead.segment !== "employer" || NO_ENROLL_TYPES.includes(lead.type)) return;
  const { getSetting } = await import("@/lib/leads");
  if ((await getSetting(CAMPAIGN_AUTO_KEY)) !== "on") return;
  const [l] = await db<{ id: string; email: string; first_name: string | null; last_name: string | null; company: string | null; owner: string; status: string; existing_client: boolean }[]>`
    select id, email, first_name, last_name, company, owner, status, existing_client from leads where id = ${leadId}`;
  if (!l || l.owner !== "labb" || l.existing_client || !["new", "contacted", "qualified"].includes(l.status)) return;
  const [before] = await db`select 1 from sequence_runs where lower(email) = ${email} and sequence = ${CAMPAIGN}`;
  if (before) return;
  const r = await startSequence(CAMPAIGN, l, null, false);
  if (r.ok) await db`insert into lead_events (lead_id, event, detail) values (${l.id}, 'sequence', 'Employer guidebook campaign started automatically')`.catch(() => {});
}

// Existing employer leads that could join the campaign: Labb's open employer leads that have never had it.
export async function campaignCandidates() {
  return sql()<{ id: string; email: string; first_name: string | null; last_name: string | null; company: string | null }[]>`
    select l.id, l.email, l.first_name, l.last_name, l.company from leads l
    where l.segment = 'employer' and l.owner = 'labb' and not l.archived and not l.existing_client and l.status in ('new', 'contacted', 'qualified')
      and l.type <> all(${NO_ENROLL_TYPES}) and l.email like '%@%'
      and not exists (select 1 from sequence_runs r where lower(r.email) = lower(l.email) and r.sequence = ${CAMPAIGN})
      and not exists (select 1 from email_suppressions s where s.email = lower(l.email) and s.audience in ('sequences', 'all'))
    order by l.created_at desc`;
}
export async function enrollCampaign(ids: string[], by: Starter) {
  const all = await campaignCandidates();
  let n = 0;
  for (const l of all.filter((x) => ids.includes(String(x.id)))) {
    const r = await startSequence(CAMPAIGN, l, by, false, { dispatch: false });
    if (r.ok) { n++; await sql()`insert into lead_events (lead_id, actor_id, actor_name, event, detail) values (${l.id}, ${by.id}, ${by.name}, 'sequence', 'Employer guidebook campaign started')`.catch(() => {}); }
  }
  void dispatchSequences(true).catch((e) => console.error("[sequences] dispatch", e));
  return n;
}
