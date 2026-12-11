import "server-only";
import { EMAIL_RE } from "@/lib/auth";
import { activeRepCount, billingSummary, hasBilling, syncRepQuantity } from "@/lib/cppBilling";
import { sql } from "@/lib/db";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { absoluteUrl, cppEmail } from "@/lib/site";

// CPP sales reps. The member is the first rep (included in the $60 CPP fee). Each rep the member adds
// is $20/month on the account's one monthly CPP charge (lib/cppBilling). Reps get their own login
// (role 'rep') and see the same member area as the account. Removing a rep deletes the login and
// lowers the monthly charge.
export const REP_MONTHLY_LABEL = "$20 per month";

export type Rep = { id: string; name: string; email: string; username: string; status: string; created_at: Date; last_login_at: Date | null };

export async function listReps(accountId: string) {
  return sql()<Rep[]>`
    select id, name, email, username, status, created_at, last_login_at
    from members where parent_member_id = ${accountId} and role = 'rep' order by lower(name)`;
}

export async function addRep(o: { accountId: string; addedById: string; name: string; email: string }) {
  const name = o.name.trim().slice(0, 120);
  const email = o.email.trim().toLowerCase().slice(0, 160);
  if (!name || !EMAIL_RE.test(email)) return { error: "Enter the rep's name and a valid email address." };
  const db = sql();
  const [account] = await db<{ id: string; name: string; email: string; clinic: string | null; cpp_subscription: string | null; cpp_billing_status: string | null }[]>`
    select id, name, email, clinic, cpp_subscription, cpp_billing_status from members where id = ${o.accountId} and role = 'member'`;
  if (!account) return { error: "CPP account not found." };
  if (!hasBilling(account)) return { error: "Add a card under Billing before adding sales reps. Reps are billed on your monthly CPP charge." };
  const [taken] = await db<{ id: string }[]>`
    select id from members where lower(email) = ${email} or id in (select member_id from member_emails where lower(email) = ${email}) limit 1`;
  if (taken) return { error: `${email} already has a Labb account. Use a different email for this rep, or contact ${cppEmail}.` };
  const { uniqueUsername } = await import("@/lib/courses");
  const username = await uniqueUsername(email);
  const [rep] = await db<{ id: string; email: string; name: string; username: string }[]>`
    insert into members (username, email, name, clinic, role, status, parent_member_id, created_by)
    values (${username}, ${email}, ${name}, ${account.clinic}, 'rep', 'invited', ${account.id}, ${o.addedById})
    returning id, email, name, username`;
  try {
    await syncRepQuantity(account.id);
  } catch (e) {
    console.error("[cpp-reps] billing update failed", e);
    await db`delete from members where id = ${rep.id}`;
    return { error: `We couldn't add the rep to your monthly charge, so the rep was not added. Try again or contact ${cppEmail}.` };
  }
  await db`insert into member_events (member_id, actor_id, event, detail) values (${account.id}, ${o.addedById}, 'rep_added', ${`${rep.name} (${rep.email}), ${REP_MONTHLY_LABEL}`})`;
  const { sendInvite } = await import("@/lib/invites");
  await sendInvite({ ...rep, role: "rep" }, account.clinic || account.name).catch((e) => console.error("[cpp-reps] invite", e));
  await sendRepCostNotice(account, rep, o.addedById).catch((e) => console.error("[cpp-reps] notice", e));
  return { ok: true as const, name: rep.name, email: rep.email };
}

// Confirms to the CPP member that a rep was added and that it costs $20 per month.
async function sendRepCostNotice(account: { id: string; name: string; email: string }, rep: { name: string; email: string }, addedBy?: string) {
  const to = new Set([account.email.toLowerCase()]);
  if (addedBy && addedBy !== account.id) {
    const [a] = await sql()<{ email: string }[]>`select email from members where id = ${addedBy}`;
    if (a) to.add(a.email.toLowerCase());
  }
  const s = await billingSummary(account.id);
  const total = s ? `$${(s.monthlyCents / 100).toFixed(0)}` : "";
  const body = `<p>Hi ${esc(account.name.split(" ")[0])},</p>
    <p><strong>${esc(rep.name)}</strong> (${esc(rep.email)}) was added as a sales rep on your Labb CPP account and has been emailed a link to set up their login.</p>
    <p><strong>Cost:</strong> each added sales rep is ${REP_MONTHLY_LABEL} on your monthly CPP charge, billed on the 1st until you remove the rep.${total ? ` Your monthly CPP charge is now ${total} ($60 CPP fee, which includes you as the first rep, plus $20 for each added rep).` : ""}</p>
    <p>To remove a rep, go to Sales reps in your CPP member area. Questions? Reply to this email or write to ${cppEmail}.</p>`;
  const text = `${rep.name} (${rep.email}) was added as a sales rep on your Labb CPP account.\nCost: each added sales rep is ${REP_MONTHLY_LABEL} on your monthly CPP charge, billed on the 1st until you remove the rep.${total ? ` Your monthly CPP charge is now ${total}.` : ""}\nRemove reps under Sales reps in your CPP member area. Questions? ${cppEmail}`;
  return sendMail([...to], "Sales rep added: $20 per month", emailLayout("Sales rep added", body, { href: absoluteUrl("/members/reps"), label: "Manage sales reps" }), text, { replyTo: cppEmail });
}

// Removes a rep: deletes the login and lowers the monthly charge.
export async function removeRep(accountId: string, repId: string, actorId: string | null) {
  const db = sql();
  const [rep] = await db<{ id: string; name: string; email: string }[]>`
    delete from members where id = ${repId} and parent_member_id = ${accountId} and role = 'rep' returning id, name, email`;
  if (!rep) return { error: "That rep isn't on this account." };
  await db`insert into member_events (member_id, actor_id, event, detail) values (${accountId}, ${actorId}, 'rep_removed', ${`${rep.name} (${rep.email})`})`;
  await syncRepQuantity(accountId).catch((e) => console.error("[cpp-reps] billing update after removal failed", e));
  return { ok: true as const, name: rep.name };
}

export { activeRepCount };
