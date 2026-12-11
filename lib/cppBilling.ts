import "server-only";
import type Stripe from "stripe";
import { stripe, stripeEnabled } from "@/lib/commerce";
import { sql } from "@/lib/db";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { absoluteUrl, cppEmail } from "@/lib/site";

// CPP billing on labb.com through Stripe, starting January 1, 2027.
// One monthly charge per CPP account, on the 1st: the $60 CPP fee (which includes the member as the
// first rep) plus $20 for each sales rep the member adds. Members save a card in the member area;
// before January 1 the subscription waits (trial) and the first charge is January 1.
// Past due: notice when the account goes past due, a daily notice in the last 15 days, and the CPP
// account is turned off at 45 days past due. No card on file after January 1 counts as past due.
export const CPP_FEE_CENTS = 6000;
export const REP_FEE_CENTS = 2000;
export const BILLING_START = new Date("2027-01-01T05:00:00Z"); // midnight Eastern, January 1, 2027
export const CLOSE_AFTER_DAYS = 45;
export const WARN_DAYS = 15;
const LIVE = ["trialing", "active", "past_due", "unpaid"];

type Acct = { id: string; name: string; email: string; clinic: string | null; stripe_customer: string | null; cpp_subscription: string | null; cpp_billing_status: string | null; cpp_past_due_since: string | null };

const todayEt = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD
const billingStarted = () => Date.now() >= BILLING_START.getTime();

function nextFirstOfMonth() {
  if (!billingStarted()) return BILLING_START;
  const [y, m] = todayEt().split("-").map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  // 05:00 UTC is midnight Eastern standard time; close enough for the billing day.
  return new Date(Date.UTC(ny, nm - 1, 1, 5, 0, 0));
}

// The two Stripe prices, found by lookup key and created the first time.
let prices: { fee: string; rep: string } | null = null;
async function cppPrices() {
  if (prices) return prices;
  const s = stripe();
  const want = [
    { key: "cpp_fee_monthly", name: "CPP membership (includes the member as the first rep)", cents: CPP_FEE_CENTS },
    { key: "cpp_rep_monthly", name: "CPP sales rep", cents: REP_FEE_CENTS },
  ];
  const found = await s.prices.list({ lookup_keys: want.map((w) => w.key), active: true, limit: 10 });
  const ids: Record<string, string> = {};
  for (const w of want) {
    const p = found.data.find((x) => x.lookup_key === w.key);
    if (p) { ids[w.key] = p.id; continue; }
    const product = await s.products.create({ name: w.name });
    const np = await s.prices.create({ product: product.id, currency: "usd", unit_amount: w.cents, recurring: { interval: "month" }, lookup_key: w.key });
    ids[w.key] = np.id;
  }
  prices = { fee: ids.cpp_fee_monthly, rep: ids.cpp_rep_monthly };
  return prices;
}

async function account(id: string) {
  const [a] = await sql()<Acct[]>`
    select id, name, email, clinic, stripe_customer, cpp_subscription, cpp_billing_status, to_char(cpp_past_due_since, 'YYYY-MM-DD') as cpp_past_due_since
    from members where id = ${id} and role = 'member'`;
  return a ?? null;
}

export async function activeRepCount(accountId: string) {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from members where parent_member_id = ${accountId} and role = 'rep' and status <> 'disabled'`;
  return r?.n ?? 0;
}

export const hasBilling = (a: { cpp_subscription: string | null; cpp_billing_status: string | null }) => Boolean(a.cpp_subscription && a.cpp_billing_status && LIVE.includes(a.cpp_billing_status));

export async function billingSummary(accountId: string) {
  const a = await account(accountId);
  if (!a) return null;
  const reps = await activeRepCount(accountId);
  const [last] = await sql()<{ at: Date }[]>`select max(created_at) as at from member_events where member_id = ${accountId} and event = 'billing_reminder'`;
  return { ...a, lastReminder: last?.at ?? null, reps, monthlyCents: CPP_FEE_CENTS + reps * REP_FEE_CENTS, set: hasBilling(a), started: billingStarted(), firstCharge: nextFirstOfMonth() };
}

// Member saves a card: Stripe Checkout for the account's subscription.
export async function startBillingCheckout(accountId: string, payerEmail: string) {
  if (!stripeEnabled) return { error: `Card payments aren't set up yet. Contact ${cppEmail}.` };
  const a = await account(accountId);
  if (!a) return { error: "CPP account not found." };
  if (hasBilling(a)) return { error: "Billing is already set up. Use Manage card to update your card." };
  const p = await cppPrices();
  const reps = await activeRepCount(accountId);
  const meta = { kind: "cpp-billing", accountId };
  const timing: Stripe.Checkout.SessionCreateParams.SubscriptionData = billingStarted()
    ? { billing_cycle_anchor: Math.floor(nextFirstOfMonth().getTime() / 1000), proration_behavior: "create_prorations" }
    : { trial_end: Math.floor(BILLING_START.getTime() / 1000) };
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: p.fee, quantity: 1 }, ...(reps ? [{ price: p.rep, quantity: reps }] : [])],
    ...(a.stripe_customer ? { customer: a.stripe_customer } : { customer_email: payerEmail }),
    ...(billingStarted() ? {} : { payment_method_collection: "always" as const }),
    metadata: meta,
    subscription_data: { ...timing, metadata: meta, description: `Labb CPP: ${a.clinic || a.name}` },
    success_url: absoluteUrl("/members/billing?saved=1"),
    cancel_url: absoluteUrl("/members/billing?canceled=1"),
  });
  return { url: session.url! };
}

// Stripe Customer Portal: update the card and see invoices. Cancel is not offered there.
export async function portalUrl(accountId: string) {
  const a = await account(accountId);
  if (!a?.stripe_customer) return { error: "Set up billing first." };
  const db = sql();
  const [cfg] = await db<{ value: string }[]>`select value from site_settings where key = 'stripe_cpp_portal_config'`;
  let configuration = cfg?.value;
  if (!configuration) {
    const c = await stripe().billingPortal.configurations.create({
      business_profile: { headline: "Labb CPP billing: update your card and see invoices" },
      features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true }, customer_update: { enabled: true, allowed_updates: ["email", "address", "name"] } },
    });
    configuration = c.id;
    await db`insert into site_settings (key, value) values ('stripe_cpp_portal_config', ${configuration}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  }
  const s = await stripe().billingPortal.sessions.create({ customer: a.stripe_customer, configuration, return_url: absoluteUrl("/members/billing") });
  return { url: s.url };
}

// Keep the subscription's rep quantity equal to the account's active reps.
export async function syncRepQuantity(accountId: string) {
  const a = await account(accountId);
  if (!a || !hasBilling(a) || !a.cpp_subscription) return;
  const p = await cppPrices();
  const reps = await activeRepCount(accountId);
  const sub = await stripe().subscriptions.retrieve(a.cpp_subscription);
  const item = sub.items.data.find((i) => i.price.id === p.rep);
  if (item && reps > 0 && item.quantity !== reps) await stripe().subscriptionItems.update(item.id, { quantity: reps, proration_behavior: "create_prorations" });
  else if (item && reps === 0) await stripe().subscriptionItems.del(item.id, { proration_behavior: "create_prorations" });
  else if (!item && reps > 0) await stripe().subscriptionItems.create({ subscription: sub.id, price: p.rep, quantity: reps, proration_behavior: "create_prorations" });
}

export async function cancelCppSubscription(accountId: string) {
  const a = await account(accountId);
  if (a?.cpp_subscription && a.cpp_billing_status !== "canceled") {
    await stripe().subscriptions.cancel(a.cpp_subscription).catch((e) => { if ((e as { code?: string }).code !== "resource_missing") throw e; });
  }
}

// Webhook: Checkout finished; save the customer and subscription on the account.
export async function billingCheckoutCompleted(accountId: string, customer: string | null, subscription: string | null) {
  if (!subscription) return;
  const sub = await stripe().subscriptions.retrieve(subscription);
  await sql()`update members set stripe_customer = coalesce(${customer}, stripe_customer), cpp_subscription = ${subscription} where id = ${accountId} and role = 'member'`;
  await sql()`insert into member_events (member_id, event, detail) values (${accountId}, 'billing_set_up', 'Card saved for CPP billing')`;
  await syncFromSubscription(sub);
  await syncRepQuantity(accountId).catch((e) => console.error("[cpp-billing] rep sync", e));
}

// Webhook: subscription changed. Returns true if it was a CPP account subscription.
export async function syncFromSubscription(sub: { id: string; status: string; metadata?: Record<string, string> | null }) {
  const db = sql();
  const [m] = await db<{ id: string; cpp_billing_status: string | null }[]>`select id, cpp_billing_status from members where cpp_subscription = ${sub.id} and role = 'member'`;
  if (!m) return false;
  const s = sub.status;
  if (s === "active") {
    await db`update members set cpp_billing_status = ${s}, cpp_past_due_since = null, cpp_fee_status = 'current', cpp_fee_note = null, cpp_fee_as_of = current_date where id = ${m.id}`;
  } else if (s === "past_due" || s === "unpaid") {
    await db`update members set cpp_billing_status = ${s}, cpp_past_due_since = coalesce(cpp_past_due_since, ${todayEt()}::date), cpp_fee_status = 'past_due', cpp_fee_as_of = current_date where id = ${m.id}`;
  } else if (s === "canceled" || s === "incomplete_expired") {
    await db`update members set cpp_billing_status = ${s}, cpp_fee_status = case when ${billingStarted()} then 'not_billed' else cpp_fee_status end where id = ${m.id}`;
  } else {
    await db`update members set cpp_billing_status = ${s} where id = ${m.id}`;
  }
  if (m.cpp_billing_status !== s) await db`insert into member_events (member_id, event, detail) values (${m.id}, 'billing_status', ${s})`;
  return true;
}

// ---- Past-due notices and closing at 45 days (runs hourly; emails go out after 9 AM Eastern) ----
export async function runCppBillingJobs() {
  try {
    if (!billingStarted()) return;
    const db = sql();
    const today = todayEt();
    // No card on file after January 1 counts as past due from January 1.
    await db`
      update members set cpp_past_due_since = greatest(created_at::date, date '2027-01-01'), cpp_fee_status = 'not_billed', cpp_fee_as_of = current_date
      where role = 'member' and cpp_status = 'active' and status <> 'disabled' and cpp_past_due_since is null
        and (cpp_subscription is null or cpp_billing_status not in ('trialing', 'active', 'past_due', 'unpaid'))`;
    const hour = Number(new Date().toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }));
    if (hour < 9) return;
    const due = await db<(Acct & { days: number })[]>`
      select id, name, email, clinic, stripe_customer, cpp_subscription, cpp_billing_status, to_char(cpp_past_due_since, 'YYYY-MM-DD') as cpp_past_due_since,
        (${today}::date - cpp_past_due_since)::int as days
      from members where role = 'member' and cpp_status = 'active' and cpp_past_due_since is not null`;
    for (const a of due) {
      try {
        if (a.days >= CLOSE_AFTER_DAYS) await closeAccount(a, today);
        else if (a.days >= CLOSE_AFTER_DAYS - WARN_DAYS) await notifyOnce(a, today, "warn", CLOSE_AFTER_DAYS - a.days);
        else await notifyOnce(a, null, "past_due", CLOSE_AFTER_DAYS - a.days);
      } catch (e) {
        console.error(`[cpp-billing] ${a.email}`, e);
      }
    }
  } catch (e) {
    console.error("[cpp-billing] job", e);
  }
}

// past_due: once per past-due period. warn: once per day in the last 15 days.
async function notifyOnce(a: Acct & { days: number }, day: string | null, kind: "past_due" | "warn", daysLeft: number) {
  const db = sql();
  const key = day ?? a.cpp_past_due_since!;
  const [ins] = await db<{ member_id: string }[]>`
    insert into cpp_billing_notices (member_id, day, kind) values (${a.id}, ${key}::date, ${kind}) on conflict do nothing returning member_id`;
  if (!ins) return;
  const first = a.name.split(" ")[0] || a.name;
  const noCard = !hasBilling(a);
  const fix = noCard ? "add a card for your CPP billing" : "update the card on your CPP billing";
  const subject = kind === "warn"
    ? `Your Labb CPP account will be closed in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`
    : "Your Labb CPP account is past due";
  const lead = kind === "warn"
    ? `<p>Your Labb Channel Partner Program account is ${a.days} days past due and <strong>will be closed in ${daysLeft} day${daysLeft === 1 ? "" : "s"}</strong>. When it closes, your CPP member area access and your sales reps' logins are turned off.</p>`
    : `<p>Your Labb Channel Partner Program account is past due${noCard ? " because there is no card on file for your monthly CPP charge" : " because your last monthly CPP charge didn't go through"}. CPP accounts are closed at ${CLOSE_AFTER_DAYS} days past due.</p>`;
  const body = `<p>Hi ${esc(first)},</p>${lead}
    <p>To keep your account open, sign in and ${fix}. Your monthly charge is the $60 CPP fee (which includes you as the first rep) plus $20 for each added sales rep.</p>
    <p>Questions? Reply to this email or write to ${cppEmail}.</p>`;
  const text = `${subject}.\nSign in and ${fix}: ${absoluteUrl("/members/billing")}\nQuestions? ${cppEmail}`;
  await sendMail(a.email, subject, emailLayout(subject.replace(/^Your /, "Your "), body, { href: absoluteUrl("/members/billing"), label: noCard ? "Add a card" : "Update my card" }), text, { replyTo: cppEmail });
  await db`insert into member_events (member_id, event, detail) values (${a.id}, 'billing_notice', ${`${subject} (${a.days} days past due)`})`;
}

async function closeAccount(a: Acct & { days: number }, today: string) {
  const db = sql();
  const [ins] = await db<{ member_id: string }[]>`
    insert into cpp_billing_notices (member_id, day, kind) values (${a.id}, ${today}::date, 'closed') on conflict do nothing returning member_id`;
  if (!ins) return;
  await cancelCppSubscription(a.id).catch((e) => console.error("[cpp-billing] cancel on close", e));
  await db`update members set cpp_status = 'inactive', cpp_status_changed_at = now(), status = 'disabled', session_version = session_version + 1 where id = ${a.id}`;
  await db`update members set status = 'disabled', session_version = session_version + 1 where parent_member_id = ${a.id} and role = 'rep'`;
  await db`insert into member_events (member_id, event, detail) values (${a.id}, 'billing_closed', ${`CPP account closed: ${a.days} days past due`})`;
  const first = a.name.split(" ")[0] || a.name;
  const body = `<p>Hi ${esc(first)},</p>
    <p>Your Labb Channel Partner Program account was ${a.days} days past due and has been closed. Your CPP member area access and your sales reps' logins are turned off, and the monthly CPP charge has stopped.</p>
    <p>To talk about reopening your account, reply to this email or write to ${cppEmail}.</p>`;
  await sendMail(a.email, "Your Labb CPP account has been closed", emailLayout("Your CPP account has been closed", body),
    `Your Labb CPP account was ${a.days} days past due and has been closed. To talk about reopening it, email ${cppEmail}.`, { replyTo: cppEmail });
}

// Admin sends the member a link to Billing in their member area to add or update their card.
export async function sendBillingReminder(accountId: string, adminId: string) {
  const s = await billingSummary(accountId);
  if (!s) return { error: "CPP account not found." };
  const first = s.name.split(" ")[0] || s.name;
  const startText = s.started ? "" : " Nothing is charged until January 1, 2027.";
  const subject = s.set ? "Manage the card for your Labb CPP billing" : "Add your card for Labb CPP billing";
  const body = `<p>Hi ${esc(first)},</p>
    <p>${s.set
      ? "You can update the card used for your Labb Channel Partner Program charges and download invoices from Billing in your CPP member area."
      : `Starting January 1, 2027, your Labb Channel Partner Program charges are billed through labb.com. Please sign in and add your card under Billing.${startText}`}</p>
    <p>Your monthly CPP charge is $${(s.monthlyCents / 100).toFixed(0)}: the $60 CPP fee (which includes you as the first rep)${s.reps ? ` plus $20 for each of your ${s.reps} added sales rep${s.reps === 1 ? "" : "s"}` : ""}, charged on the 1st of each month.</p>
    <p>Questions? Reply to this email or write to ${cppEmail}.</p>`;
  const text = `${subject}. Sign in at ${absoluteUrl("/members/billing")}. Monthly CPP charge: $${(s.monthlyCents / 100).toFixed(0)}. Questions? ${cppEmail}`;
  const ok = await sendMail(s.email, subject, emailLayout(subject, body, { href: absoluteUrl("/members/billing"), label: s.set ? "Manage my card" : "Add my card" }), text, { replyTo: cppEmail });
  if (ok) await sql()`insert into member_events (member_id, actor_id, event, detail) values (${accountId}, ${adminId}, 'billing_reminder', ${subject})`;
  return ok ? { ok: true as const, email: s.email } : { error: "The email didn't send. Check the mail settings." };
}

// ---- Read-only check: which CPP members already have a Stripe customer with a saved card ----
export type StripeCheckRow = {
  id: string; name: string; email: string; clinic: string | null; emails: string[];
  customers: { id: string; email: string | null; created: number;
    cards: { id: string; brand: string; last4: string; exp: string; isDefault: boolean; expired: boolean }[];
    subs: { id: string; status: string; amount: string; interval: string; description: string }[] }[];
};
export async function stripeCardCheck(): Promise<StripeCheckRow[]> {
  const db = sql();
  const members = await db<{ id: string; name: string; email: string; clinic: string | null; alts: string[] | null }[]>`
    select m.id, m.name, m.email, m.clinic,
      (select array_agg(lower(e.email)) from member_emails e where e.member_id = m.id) as alts
    from members m where m.role = 'member' and m.cpp_status = 'active'
    order by lower(coalesce(m.clinic, m.name))`;
  const s = stripe();
  const now = new Date();
  const out: StripeCheckRow[] = [];
  for (const m of members) {
    const emails = [...new Set([m.email.toLowerCase(), ...(m.alts ?? [])])];
    const seen = new Set<string>();
    const customers: StripeCheckRow["customers"] = [];
    for (const e of emails) {
      const list = await s.customers.list({ email: e, limit: 10 });
      for (const c of list.data) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const defPm = typeof c.invoice_settings?.default_payment_method === "string" ? c.invoice_settings.default_payment_method : c.invoice_settings?.default_payment_method?.id;
        const defSrc = typeof c.default_source === "string" ? c.default_source : c.default_source?.id;
        const pms = await s.paymentMethods.list({ customer: c.id, type: "card", limit: 10 });
        const cards = pms.data.map((p) => ({
          id: p.id, brand: p.card?.brand ?? "card", last4: p.card?.last4 ?? "????",
          exp: `${p.card?.exp_month}/${p.card?.exp_year}`, isDefault: p.id === defPm || p.id === defSrc,
          expired: !!p.card && (p.card.exp_year < now.getFullYear() || (p.card.exp_year === now.getFullYear() && p.card.exp_month < now.getMonth() + 1)),
        }));
        const subsList = await s.subscriptions.list({ customer: c.id, status: "all", limit: 10 });
        const subs = subsList.data.filter((x) => ["active", "trialing", "past_due", "unpaid"].includes(x.status)).map((x) => {
          const cents = x.items.data.reduce((t, i) => t + (i.price.unit_amount ?? 0) * (i.quantity ?? 1), 0);
          const iv = x.items.data[0]?.price.recurring;
          return { id: x.id, status: x.status, amount: `$${(cents / 100).toFixed(2)}`, interval: iv ? `${iv.interval_count > 1 ? iv.interval_count + " " : ""}${iv.interval}` : "", description: x.description || x.items.data.map((i) => i.price.nickname || "").filter(Boolean).join(", ") };
        });
        customers.push({ id: c.id, email: c.email, created: c.created, cards, subs });
      }
    }
    out.push({ id: m.id, name: m.name, email: m.email, clinic: m.clinic, emails, customers });
  }
  return out;
}

// ---- Fee list (Kelly's 11/23/2026 sheet) linking ----
export async function relinkFeeSheet() {
  const db = sql();
  await db`
    update cpp_fee_sheet f set member_id = m.id
    from members m
    where f.member_id is null and m.role = 'member'
      and (lower(trim(m.email)) = any (string_to_array(lower(replace(f.emails, ' ', '')), ';'))
           or exists (select 1 from member_emails e where e.member_id = m.id and lower(e.email) = any (string_to_array(lower(replace(f.emails, ' ', '')), ';'))))`;
  await db`
    update members m set cpp_fee_status = f.status, cpp_fee_note = f.note, cpp_fee_as_of = '2026-11-23'
    from cpp_fee_sheet f where f.member_id = m.id and m.cpp_fee_status = 'not_billed' and m.cpp_subscription is null`;
}

export async function linkFeeRow(rowId: string, memberId: string, adminId: string) {
  if (!/^\d+$/.test(rowId)) return { error: "Pick a fee list row." };
  const db = sql();
  const [m] = await db<{ id: string; name: string }[]>`select id, name from members where id = ${memberId} and role = 'member'`;
  if (!m) return { error: "Pick a CPP member to link." };
  const [f] = await db<{ partner: string; status: string; note: string | null }[]>`update cpp_fee_sheet set member_id = ${m.id} where id = ${rowId} returning partner, status, note`;
  if (!f) return { error: "That fee list row wasn't found." };
  await db`update members set cpp_fee_status = ${f.status}, cpp_fee_note = ${f.note}, cpp_fee_as_of = '2026-11-23' where id = ${m.id} and cpp_subscription is null`;
  await db`insert into member_events (member_id, actor_id, event, detail) values (${m.id}, ${adminId}, 'fee_linked', ${`Linked to "${f.partner}" on the CPP fee list (${f.status === "past_due" ? "past due" : "paying"})`})`;
  return { ok: true as const, partner: f.partner, name: m.name };
}
