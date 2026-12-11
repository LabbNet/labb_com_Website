import "server-only";
import { EMAIL_RE } from "@/lib/auth";
import { stripe, stripeEnabled } from "@/lib/commerce";
import { sql } from "@/lib/db";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { absoluteUrl, cppEmail } from "@/lib/site";

// CPP sales reps. A CPP member adds a rep from the member area; each rep is a $20/month Stripe
// subscription paid by card. The rep's login (role 'rep') is created once Stripe confirms payment,
// and they see the same member area as the account. Removing a rep cancels the subscription.
export const REP_MONTHLY_CENTS = 2000;
export const REP_MONTHLY_LABEL = "$20 per month";

export type Rep = { id: string; name: string; email: string; username: string; status: string; created_at: Date; last_login_at: Date | null; rep_stripe_subscription: string | null };

export async function listReps(accountId: string) {
  return sql()<Rep[]>`
    select id, name, email, username, status, created_at, last_login_at, rep_stripe_subscription
    from members where parent_member_id = ${accountId} and role = 'rep' order by lower(name)`;
}

// Starts Stripe Checkout for one rep. Returns the checkout URL, or an error to show the member.
export async function startRepCheckout(o: { accountId: string; accountName: string; addedById: string; payerEmail: string; name: string; email: string }) {
  const name = o.name.trim().slice(0, 120);
  const email = o.email.trim().toLowerCase().slice(0, 160);
  if (!name || !EMAIL_RE.test(email)) return { error: "Enter the rep's name and a valid email address." };
  if (!stripeEnabled) return { error: "Card payments aren't set up yet. Contact Labb at " + cppEmail + " to add a rep." };
  const [taken] = await sql()<{ id: string }[]>`select id from members where lower(email) = ${email} or id in (select member_id from member_emails where lower(email) = ${email}) limit 1`;
  if (taken) return { error: `${email} already has a Labb account. Use a different email for this rep, or contact ${cppEmail}.` };
  const meta = { kind: "cpp-rep", accountId: o.accountId, addedBy: o.addedById, repName: name, repEmail: email };
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: REP_MONTHLY_CENTS,
        recurring: { interval: "month" },
        product_data: { name: "CPP sales rep", description: `${name} (${email}) on ${o.accountName}` },
      },
    }],
    customer_email: o.payerEmail,
    metadata: meta,
    subscription_data: { metadata: meta, description: `CPP sales rep ${name} (${email}) on ${o.accountName}` },
    success_url: absoluteUrl("/members/reps?added=1"),
    cancel_url: absoluteUrl("/members/reps?canceled=1"),
  });
  return { url: session.url! };
}

// Stripe webhook: payment confirmed, so create the rep's login and send the invite.
export async function createRepFromCheckout(meta: Record<string, string>, subscriptionId: string | null) {
  const db = sql();
  const email = (meta.repEmail || "").toLowerCase();
  const [account] = await db<{ id: string; name: string; email: string; clinic: string | null }[]>`
    select id, name, email, clinic from members where id = ${meta.accountId} and role = 'member'`;
  if (!account || !EMAIL_RE.test(email)) {
    console.error(`[cpp-reps] checkout paid but account ${meta.accountId} or email ${email} is invalid; subscription ${subscriptionId}`);
    return;
  }
  const [existing] = await db<{ id: string; parent_member_id: string | null }[]>`select id, parent_member_id from members where lower(email) = ${email} limit 1`;
  if (existing) {
    if (existing.parent_member_id === account.id) {
      if (subscriptionId) await db`update members set rep_stripe_subscription = ${subscriptionId} where id = ${existing.id}`;
      return;
    }
    // Email was taken after checkout started: don't bill for a rep we can't create.
    console.error(`[cpp-reps] ${email} already has an account; canceling subscription ${subscriptionId}`);
    if (subscriptionId) await stripe().subscriptions.cancel(subscriptionId).catch((e) => console.error("[cpp-reps] cancel", e));
    return;
  }
  const { uniqueUsername } = await import("@/lib/courses");
  const username = await uniqueUsername(email);
  const [rep] = await db<{ id: string; email: string; name: string; username: string }[]>`
    insert into members (username, email, name, clinic, role, status, parent_member_id, rep_stripe_subscription, created_by)
    values (${username}, ${email}, ${meta.repName || email}, ${account.clinic}, 'rep', 'invited', ${account.id}, ${subscriptionId}, ${meta.addedBy || null})
    returning id, email, name, username`;
  await db`insert into member_events (member_id, actor_id, event, detail) values (${account.id}, ${meta.addedBy || null}, 'rep_added', ${`${rep.name} (${rep.email}), ${REP_MONTHLY_LABEL}`})`;
  const { sendInvite } = await import("@/lib/invites");
  await sendInvite({ ...rep, role: "rep" }, account.clinic || account.name).catch((e) => console.error("[cpp-reps] invite", e));
  await sendRepCostNotice(account, rep, meta.addedBy).catch((e) => console.error("[cpp-reps] notice", e));
}

// Confirms to the CPP member that a rep was added and that it costs $20 per month.
async function sendRepCostNotice(account: { id: string; name: string; email: string; clinic: string | null }, rep: { name: string; email: string }, addedBy?: string) {
  const to = new Set([account.email.toLowerCase()]);
  if (addedBy && addedBy !== account.id) {
    const [a] = await sql()<{ email: string }[]>`select email from members where id = ${addedBy}`;
    if (a) to.add(a.email.toLowerCase());
  }
  const body = `<p>Hi ${esc(account.name.split(" ")[0])},</p>
    <p><strong>${esc(rep.name)}</strong> (${esc(rep.email)}) was added as a sales rep on your Labb CPP account and has been emailed a link to set up their login.</p>
    <p><strong>Cost:</strong> each sales rep is ${REP_MONTHLY_LABEL}, charged to the card used at checkout. The charge repeats monthly until you remove the rep.</p>
    <p>To remove a rep and stop the charge, go to Sales reps in your CPP member area. Questions? Reply to this email or write to ${cppEmail}.</p>`;
  const text = `${rep.name} (${rep.email}) was added as a sales rep on your Labb CPP account.\nCost: each sales rep is ${REP_MONTHLY_LABEL}, charged to the card used at checkout, monthly until you remove the rep.\nRemove reps under Sales reps in your CPP member area. Questions? ${cppEmail}`;
  return sendMail([...to], "Sales rep added: $20 per month", emailLayout("Sales rep added", body, { href: absoluteUrl("/members/reps"), label: "Manage sales reps" }), text, { replyTo: cppEmail });
}

// Removes a rep from an account: cancels the Stripe subscription, then deletes the login.
export async function removeRep(accountId: string, repId: string, actorId: string | null) {
  const db = sql();
  const [rep] = await db<{ id: string; name: string; email: string; rep_stripe_subscription: string | null }[]>`
    select id, name, email, rep_stripe_subscription from members where id = ${repId} and parent_member_id = ${accountId} and role = 'rep'`;
  if (!rep) return { error: "That rep isn't on this account." };
  if (rep.rep_stripe_subscription) {
    try {
      await stripe().subscriptions.cancel(rep.rep_stripe_subscription);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "resource_missing") {
        console.error("[cpp-reps] cancel failed", e);
        return { error: `We couldn't stop the $20 monthly charge for ${rep.name}, so the rep was not removed. Try again or contact ${cppEmail}.` };
      }
    }
  }
  await db`delete from members where id = ${rep.id}`;
  await db`insert into member_events (member_id, actor_id, event, detail) values (${accountId}, ${actorId}, 'rep_removed', ${`${rep.name} (${rep.email})`})`;
  return { ok: true as const, name: rep.name };
}

// Cancels every rep subscription on an account (before the account is deleted or merged away with no reps kept).
export async function cancelAllRepSubscriptions(accountId: string) {
  const reps = await listReps(accountId);
  for (const r of reps) {
    if (r.rep_stripe_subscription) await stripe().subscriptions.cancel(r.rep_stripe_subscription).catch((e) => console.error("[cpp-reps] cancel", e));
  }
  return reps.length;
}

// Stripe webhook: a rep subscription ended (card failed for good, or canceled in Stripe). Turn off that rep's login.
export async function repSubscriptionEnded(subscriptionId: string) {
  const db = sql();
  const [rep] = await db<{ id: string; name: string; email: string; parent_member_id: string }[]>`
    update members set status = 'disabled', session_version = session_version + 1, rep_stripe_subscription = null
    where rep_stripe_subscription = ${subscriptionId} and role = 'rep' returning id, name, email, parent_member_id`;
  if (rep) await db`insert into member_events (member_id, event, detail) values (${rep.parent_member_id}, 'rep_disabled', ${`${rep.name} (${rep.email}): $20 monthly subscription ended`})`;
  return Boolean(rep);
}
