import "server-only";
// Lead to client: what happens after a quote is scheduled. The confirmation email, and the sender that
// hands a quote to Labb's billing system on its start date, with backoff and staff alerts.
// Client-facing text says "Labb", never the billing system's name; staff alerts scrub it too (forwarded).
import { sql } from "@/lib/db";
import { buildHandoverBody, hasFirstShipment, InvalidQuote, isFirstOrderProduct, nextRetryAt, postHandover, sendStartDate, shouldAlert, type HandoverOutcome } from "@/lib/handover";
import { leadName, logLeadEvent, type LeadRow } from "@/lib/leads";
import { freddyConfig, todayEt, validStartDate, ymd } from "@/lib/leadToClient";
import { esc, emailLayout, sendMail } from "@/lib/mail";
import { onboardingEmails } from "@/lib/onboardingPdf";
import { notifyRep, quoteNumber, quoteUrl, repFor, termInfo, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";
import { absoluteUrl } from "@/lib/site";

/** Link in the confirmation email for moving the start date (until it arrives). */
export const startDateLink = (token: string) => `${quoteUrl(token)}?start=1#start`;

const longDate = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * Confirmation sent to the lead once their card is saved and the quote is scheduled. The account is set up
 * right away (LC-32); billing, and the first shipment when the quote has one, start on the start date.
 * The lead can move the date online until the day before it (clientCanChangeStart), so the link is left
 * out on the day. `items` are the quote's lines (excluded lines are ignored).
 */
export function scheduledEmail(q: SalesQuote, lead: LeadRow, items: QuoteItem[], now: Date = new Date()): { subject: string; html: string; text: string } {
  const date = q.start_date ? longDate(q.start_date) : "your start date";
  const term = termInfo(q.saas_term);
  const link = startDateLink(q.token);
  const changeable = !!q.start_date && ymd(new Date(q.start_date)) > todayEt(now);
  const ships = hasFirstShipment(items);
  // Subscription only left a product off (excluded with a quantity; "remove empty" only excludes lines at 0), so
  // Labb sets up a first order. Fees left off alone mean no first order.
  const subOnly = items.some((i) => i.excluded && i.qty > 0 && isFirstOrderProduct(i));
  // Setup and service fees still on the quote: one-time, priced, not a product (review W3).
  const fees = items.some((i) => !i.excluded && i.billing === "once" && i.qty > 0 && i.unit_cents > 0 && !isFirstOrderProduct(i));
  const feeLine = fees ? " Setup and service fees are billed with your first invoice." : "";
  // Until the handover is confirmed (still scheduled, as when the card is saved) the account is being set up;
  // "ready now" only for a started quote (review N1).
  const ready = q.status === "started";
  const subject = ready ? `Your Labb account is ready. Billing starts ${date}` : `We're setting up your Labb account. Billing starts ${date}`;
  const paras = [
    `Hi ${lead.first_name || "there"},`,
    `Thank you for signing quote ${quoteNumber(q)}. Your card is saved. Nothing was charged.`,
    `${ready ? "Your account is ready now." : "We're setting up your account now. It'll be ready in a few minutes."} Billing starts on ${date}.${ships ? ` Your first shipment goes out on ${date}.` : ""} Look out for a separate email with your login.`,
    ships
      ? `From ${date} your card on file is billed: software billed ${term.value}, and equipment and shipping when it ships.${feeLine} Taxes are added where they apply.`
      : `From ${date} your card on file is billed for software, billed ${term.value}.${feeLine} Taxes are added where they apply.`,
    // The first order: only when subscription only left items off for Labb to set up with the lead (review W2, W3).
    ...(subOnly
      ? [ships
        ? "Items your Labb rep set on the quote stay on your order. Your Labb team will contact you to set up the rest of your first order."
        : "Your Labb team will contact you to set up your first order."]
      : []),
    ...(changeable ? [`Need a different start date? You can change it until the day before ${date}: ${link}`] : []),
  ];
  const html = emailLayout(
    ready ? "Your account is ready" : "We're setting up your account",
    paras.map((p) => `<p>${esc(p)}</p>`).join(""),
    changeable ? { href: link, label: "Change your start date" } : undefined,
  );
  return { subject, html, text: paras.join("\n\n") };
}

// ---- Scheduled sender ----
// Due: scheduled (the card is saved; the handover runs at signing, LC-32, whatever the start date), or a
// failed handover whose next retry time has passed. The body carries the chosen start date; the billing
// system holds the first bill and first order until then.
// Every time check uses the caller's `now`, so the rule is the same in tests and on the server.
const STALE_CLAIM = "15 minutes";

type Db = ReturnType<typeof sql>;
const dueWhere = (db: Db, now: Date) => db`flow = 'lead-to-client' and (
    status = 'scheduled'
    or (status = 'handover_failed' and handover_next_at <= ${now}))
  and (handover_claimed_at is null or handover_claimed_at < ${now}::timestamptz - ${STALE_CLAIM}::interval)`;

/**
 * Claims a due quote for this instance. The conditional UPDATE is the only guard: during a deploy two
 * instances run the sender, and only one gets the row. The first claim also stores the body, in the
 * same transaction; every later send posts that stored string unchanged (contract A5).
 * A future start date is sent as chosen. A start date already gone (a late card save) is sent as today (ET): the
 * account can't start earlier. The stored start date moves with it, and the move is logged, in the same
 * transaction, so the quote, admin and the billing system agree.
 * Throws InvalidQuote, with the claim kept, when the quote's data can't make a body; any other error
 * rolls the claim back so the next tick tries again.
 */
export async function claimHandover(quoteId: string, now: Date): Promise<SalesQuote | null> {
  const id = /^\d+$/.test(quoteId) ? quoteId : "0";
  const r = await sql().begin(async (tx) => {
    const [q] = await tx<SalesQuote[]>`update sales_quotes set handover_claimed_at = ${now}
      where id = ${id} and ${dueWhere(tx as unknown as Db, now)} returning *`;
    if (!q) return null;
    if (q.handover_body) return q;
    const items = await tx<QuoteItem[]>`select * from sales_quote_items where quote_id = ${q.id} order by sort, id`;
    const [lead] = await tx<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
    if (!lead) return new InvalidQuote(`Quote ${q.id} has no lead`);
    const rep = await repFor(q);
    const today = todayEt(now);
    const before = q.start_date ? ymd(new Date(q.start_date)) : null;
    const moved = !!before && before < today;
    const start = moved ? new Date(`${today}T00:00:00Z`) : q.start_date;
    let body: string;
    try {
      body = JSON.stringify(buildHandoverBody({ ...q, start_date: start }, items, lead, rep?.email || "info@labb.com"));
    } catch (e) {
      if (e instanceof InvalidQuote) return e; // commit the claim: only this instance records the failure
      throw e;
    }
    if (moved) {
      await tx`update sales_quotes set handover_body = ${body}, start_date = ${today}::date, updated_at = now() where id = ${q.id}`;
      await tx`insert into lead_events (lead_id, actor_id, actor_name, event, detail)
        values (${q.lead_id}, null, 'Website', 'quote', ${`Quote ${quoteNumber(q)}: start date moved from ${before} to ${today} (the start date passed before the account was set up)`})`;
    } else {
      await tx`update sales_quotes set handover_body = ${body} where id = ${q.id}`;
    }
    return { ...q, handover_body: body, start_date: start };
  });
  if (r instanceof InvalidQuote) throw r;
  return r;
}

const scrub = (s: string) => s.replace(/freddy/gi, "the billing system");

/** Staff alert for a failed handover. Never names the billing system, because it may be forwarded. */
export function handoverAlertEmail(q: SalesQuote, lead: LeadRow, o: Extract<HandoverOutcome, { kind: "failed" }>, exhausted: boolean): { subject: string; html: string; text: string } {
  const who = lead.company || leadName(lead);
  const link = absoluteUrl(`/admin/sales-quotes/${q.id}`);
  const subject = `${exhausted ? "Account setup stopped retrying" : "Account setup failed"}: ${who} (${quoteNumber(q)})`;
  const next = !o.retryable
    ? "It won't be retried automatically. Fix the cause, then press Retry on the quote."
    : exhausted
      ? "Automatic retries have stopped. Fix the cause, then press Retry on the quote."
      : "It retries automatically. You'll hear again only if the retries stop.";
  const paras = [
    `Account setup for ${who}, quote ${quoteNumber(q)}, failed (attempt ${q.handover_attempts}).`,
    `Step: ${o.step || "none"} · Error: ${o.error} · ${o.message}`,
    next,
    `Open the quote: ${link}`,
  ].map(scrub);
  const html = emailLayout(scrub(subject), paras.slice(0, 3).map((p) => `<p>${esc(p)}</p>`).join(""), { href: link, label: "Open the quote" });
  return { subject: scrub(subject), html: scrub(html), text: paras.join("\n\n") };
}

/** Writes the answer to the quote, clears the claim, and tells staff when the alert rule says so. */
export async function recordHandoverOutcome(quoteId: string, o: HandoverOutcome, now: Date = new Date()): Promise<void> {
  const db = sql();
  if (o.kind === "started") {
    const [q] = await db<SalesQuote[]>`update sales_quotes set status = 'started', started_at = ${now}, handover_result = ${db.json(o.result)},
        handover_error = null, handover_next_at = null, handover_claimed_at = null, updated_at = now()
      where id = ${quoteId} returning *`;
    if (!q) return;
    await db`update leads set status = 'won', updated_at = now() where id = ${q.lead_id} and status not in ('existing-client')`;
    await logLeadEvent(q.lead_id, "quote", `Client set up from quote ${quoteNumber(q)}. Lead marked Won.`, null);
    const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
    if (lead) {
      await notifyRep(q, lead, `Quote ${quoteNumber(q)}: client set up`,
        `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} is set up as a Labb client from <strong>${esc(q.title)}</strong>. They get their login by email today.</p>`).catch((e) => console.error("[handover] rep notice", e));
    }
    return;
  }
  const err = { step: o.step, error: o.error, message: o.message, retryable: o.retryable };
  // A late failure (another instance's in_progress answer, say) never overwrites a quote that started.
  const [a] = await db<{ handover_attempts: number }[]>`update sales_quotes set handover_attempts = handover_attempts + 1
    where id = ${quoteId} and status in ('scheduled', 'handover_failed') returning handover_attempts`;
  if (!a) return;
  const attempts = a.handover_attempts;
  const next = o.retryable ? nextRetryAt(attempts, now) : null;
  const exhausted = o.retryable && next === null;
  const [q] = await db<SalesQuote[]>`update sales_quotes set status = 'handover_failed', handover_error = ${db.json(err)},
      handover_next_at = ${next}, handover_claimed_at = null, updated_at = now()
    where id = ${quoteId} and status in ('scheduled', 'handover_failed') returning *`;
  if (!q || !shouldAlert(attempts, o.retryable, exhausted)) return;
  const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
  if (!lead) return;
  const rep = await repFor(q);
  const to = [...new Set([...(await onboardingEmails()), (rep?.email || "info@labb.com").toLowerCase()])];
  const m = handoverAlertEmail(q, lead, o, exhausted);
  await sendMail(to, m.subject, m.html, m.text).catch((e) => console.error("[handover] alert", e));
  await db`update sales_quotes set handover_alerted_at = ${now} where id = ${quoteId}`;
}

/**
 * Staff alert for a scheduled quote still not handed over a day after its start date. The handover is due at
 * signing, so a quote still scheduled then has been stuck since its card was saved. Never names the billing system.
 */
export function overdueAlertEmail(q: SalesQuote, lead: LeadRow): { subject: string; html: string; text: string } {
  const who = lead.company || leadName(lead);
  const link = absoluteUrl(`/admin/sales-quotes/${q.id}`);
  const subject = `Account setup overdue: ${who} (${quoteNumber(q)})`;
  const paras = [
    `Quote ${quoteNumber(q)} for ${who} was due to start on ${q.start_date ? ymd(new Date(q.start_date)) : "its start date"}, and the account still isn't set up.`,
    "The sender keeps trying every minute, but something is stopping it: the billing link may not be configured, or an error repeats on every try. Check the server logs.",
    `Open the quote: ${link}`,
  ].map(scrub);
  const html = emailLayout(scrub(subject), paras.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join(""), { href: link, label: "Open the quote" });
  return { subject: scrub(subject), html: scrub(html), text: paras.join("\n\n") };
}

/**
 * Alerts the rep and onboarding once for each scheduled quote still not handed over a day after its start
 * date (the sender wasn't configured, or an error other than a bad quote repeats). handover_alerted_at is
 * the once-only marker: a scheduled quote has never had a failure alert, and the conditional UPDATE lets
 * only one instance send it.
 */
export async function alertOverdueHandovers(now: Date): Promise<number> {
  const db = sql();
  const rows = await db<SalesQuote[]>`update sales_quotes set handover_alerted_at = ${now}
    where flow = 'lead-to-client' and status = 'scheduled' and start_date < ${todayEt(now)}::date and handover_alerted_at is null
    returning *`;
  for (const q of rows) {
    try {
      const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id}`;
      if (!lead) continue;
      const rep = await repFor(q).catch(() => null);
      const to = [...new Set([...(await onboardingEmails()), (rep?.email || "info@labb.com").toLowerCase()])];
      const m = overdueAlertEmail(q, lead);
      await sendMail(to, m.subject, m.html, m.text);
    } catch (e) {
      console.error("[handover] overdue alert", q.id, e);
    }
  }
  return rows.length;
}

/**
 * Sends every due handover once. Returns how many were posted. No in-process re-entrancy flag: the claim
 * protects each row (the instrumentation wrapper only skips overlapping ticks).
 */
export async function runHandoverJobs(now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<number> {
  if (!freddyConfig()) {
    await alertOverdueHandovers(now);
    return 0;
  }
  const db = sql();
  const due = await db<{ id: string }[]>`select id::text from sales_quotes where ${dueWhere(db, now)} order by start_date, id limit 20`;
  // `now` picks what is due; each claim and outcome uses the time it really happens (now plus the time the
  // tick has run), so a long tick neither makes its own claims look stale nor writes a backoff in the past.
  const started = Date.now();
  const at = () => new Date(now.getTime() + (Date.now() - started));
  let posted = 0;
  for (const { id } of due) {
    let q: SalesQuote | null;
    try {
      q = await claimHandover(id, at());
    } catch (e) {
      console.error("[handover] claim", id, e);
      // The quote's own data can't make a body (missing billing or start date). Staff fix it; it won't
      // post as is. Any other error (a passing database error) is left for the next tick.
      if (e instanceof InvalidQuote) {
        await recordHandoverOutcome(id, { kind: "failed", retryable: false, step: null, error: "invalid_quote", message: e.message }, at());
      }
      continue;
    }
    if (!q?.handover_body) continue;
    posted++;
    const o = await postHandover(id, q.handover_body, fetchImpl);
    await recordHandoverOutcome(id, o, at());
  }
  // After the sends: a quote claimed late today has had its start date moved to today, so only quotes
  // the sender truly couldn't hand over are left.
  await alertOverdueHandovers(at());
  return posted;
}

// ---- Staff Retry and start-date changes ----

/** Staff Retry for a failed handover: the next tick (within a minute) posts the stored body again. */
export async function retryHandover(quoteId: string, by: { id: string; name: string }): Promise<boolean> {
  const [q] = await sql()<SalesQuote[]>`update sales_quotes set handover_next_at = now(), handover_attempts = 0, updated_at = now()
    where id = ${quoteId} and status = 'handover_failed' and flow = 'lead-to-client' returning *`;
  if (!q) return false;
  await logLeadEvent(q.lead_id, "quote", `Retry of account setup queued for quote ${quoteNumber(q)}`, by);
  return true;
}

/**
 * Whether the lead may still move the start date online: scheduled (not yet handed over) or started (handed
 * over at signing, LC-32), and the day hasn't come. After the handover the billing system has the final say.
 */
export function clientCanChangeStart(q: Pick<SalesQuote, "status" | "flow" | "start_date">, now: Date = new Date()): boolean {
  return q.flow === "lead-to-client" && (q.status === "scheduled" || q.status === "started") &&
    !!q.start_date && ymd(new Date(q.start_date)) > todayEt(now);
}

export type StartDateError = "not_scheduled" | "invalid_date" | "already_started" | "try_later";

/**
 * Moves a lead-to-client quote's start date. A client can't move it on or after the day; staff can.
 * Not yet sent (no stored body, no claim): the local change, as before. The final UPDATE repeats every
 * guard, so a sender claim between the checks and the write wins, and the caller is asked to try later.
 * Sent (body stored or a send claimed): the billing system moves its first bill and held first order
 * (contract C5); only its 200 changes the local date. The stored body is never touched (contract A5).
 */
export async function changeStartDate(
  quoteId: string,
  newYmd: string,
  by: "client" | { id: string; name: string },
  now: Date = new Date(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; error: StartDateError }> {
  const db = sql();
  const id = /^\d+$/.test(quoteId) ? quoteId : "0";
  const today = todayEt(now);
  const client = by === "client";
  const [q] = await db<SalesQuote[]>`select * from sales_quotes where id = ${id}`;
  if (!q || q.flow !== "lead-to-client" || !(q.status === "scheduled" || q.status === "started")) return { ok: false, error: "not_scheduled" };
  if (client && !(q.start_date && ymd(new Date(q.start_date)) > today)) return { ok: false, error: "not_scheduled" };
  if (!validStartDate(newYmd, today)) return { ok: false, error: "invalid_date" };
  const old = q.start_date ? ymd(new Date(q.start_date)) : "none";
  // Changes for one quote run one at a time (review S1): a per-quote transaction lock is held across the
  // billing system call and the local update, so labb.com always ends on the date the billing system took.
  // A change never waits for it (review S-a): if another change holds the quote, this one is asked to try
  // later at once, so a slow billing system can't stack up waiters on the small connection pool.
  // Inside the lock the row is read again; if another change moved it (or its state changed) since the
  // first read, this one is refused and the caller is asked to try again with the page as it is now.
  // A repeat of the date the quote already has (a double click) is a success with nothing to do.
  const res = await db.begin(async (tx): Promise<{ ok: true; u: SalesQuote | null } | { ok: false; error: StartDateError }> => {
    const [{ locked }] = await tx<{ locked: boolean }[]>`select pg_try_advisory_xact_lock(hashtextextended(${`sales_quote_start_date:${id}`}, 0)) as locked`;
    if (!locked) return { ok: false, error: "try_later" };
    const [n] = await tx<SalesQuote[]>`select * from sales_quotes where id = ${id}`;
    if (n && n.flow === "lead-to-client" && (n.status === "scheduled" || n.status === "started") && n.start_date && ymd(new Date(n.start_date)) === newYmd) return { ok: true, u: null };
    const same = !!n && (n.start_date ? ymd(new Date(n.start_date)) : "none") === old && n.status === q.status
      && !!n.handover_body === !!q.handover_body && !!n.handover_claimed_at === !!q.handover_claimed_at;
    if (!same) return { ok: false, error: n && n.flow === "lead-to-client" && (n.status === "scheduled" || n.status === "started") ? "try_later" : "not_scheduled" };
    if (n.status === "scheduled" && !n.handover_body && !n.handover_claimed_at) {
      // Not yet sent: the local change. The UPDATE repeats every guard, so a sender claim made since wins.
      const [u] = await tx<SalesQuote[]>`update sales_quotes set start_date = ${newYmd}::date, updated_at = now()
        where id = ${id} and flow = 'lead-to-client' and status = 'scheduled' and handover_body is null and handover_claimed_at is null
          and (${!client}::boolean or start_date > ${today}::date)
        returning *`;
      if (u) return { ok: true, u };
      const [r] = await tx<SalesQuote[]>`select * from sales_quotes where id = ${id}`;
      return { ok: false, error: r?.handover_body || r?.handover_claimed_at || r?.status === "started" ? "try_later" : "not_scheduled" };
    }
    const o = await sendStartDate(freddyConfig(), id, newYmd, fetchImpl);
    if (o.kind === "already_started") return { ok: false, error: "already_started" };
    if (o.kind === "invalid") return { ok: false, error: "invalid_date" };
    if (o.kind === "try_later") {
      console.error("[quote] start date change not confirmed", id, o.reason);
      return { ok: false, error: "try_later" };
    }
    const [u] = await tx<SalesQuote[]>`update sales_quotes set start_date = ${o.start_date}::date, updated_at = now() where id = ${id} returning *`;
    return u ? { ok: true, u } : { ok: false, error: "not_scheduled" };
  });
  if (!res.ok) return res;
  if (!res.u) return { ok: true };
  const u = res.u;
  const moved = ymd(new Date(u.start_date!));
  await logLeadEvent(u.lead_id, "quote", `Start date for quote ${quoteNumber(u)} changed from ${old} to ${moved}${client ? " by the client" : ""}`, client ? null : by);
  if (!client) {
    const [lead] = await db<LeadRow[]>`select * from leads where id = ${u.lead_id}`;
    if (lead) {
      const items = await db<QuoteItem[]>`select * from sales_quote_items where quote_id = ${u.id} order by sort, id`;
      const m = scheduledEmail(u, lead, items, now);
      await sendMail(u.billing?.email || lead.email, m.subject, m.html, m.text).catch((e) => console.error("[quote] start date email", e));
    }
  }
  return { ok: true };
}
