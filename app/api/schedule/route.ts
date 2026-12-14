import { cookies } from "next/headers";
import { sameOrigin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { logLeadEvent, type LeadRow } from "@/lib/leads";
import { bookMeeting, hostBySlug, isMemberSlug, memberBySlug, newToken } from "@/lib/meetings";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { absoluteUrl, cppEmail } from "@/lib/site";
import { linkVisitor } from "@/lib/visitors";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

// Booking from the general /schedule link. Uses the person's open Labb lead if they have one,
// otherwise creates a lead, then books the call exactly like the private booking link does.
export async function POST(req: Request) {
  const fd = await req.formData();
  const slug = field(fd, "with", 40).toLowerCase();
  const back = /^[a-z]{1,30}$/.test(slug) || isMemberSlug(slug) ? `/schedule/${slug}` : "/schedule";
  if (!(await sameOrigin())) return go(req, back);
  if (field(fd, "website", 200)) return go(req, back); // bot trap
  const v = {
    first: field(fd, "first_name", 80), last: field(fd, "last_name", 80), email: field(fd, "email", 200).toLowerCase(),
    company: field(fd, "company", 160), phone: field(fd, "phone", 40), notes: field(fd, "notes", 1000),
  };
  if (!v.first || !v.company || !EMAIL.test(v.email)) return go(req, `${back}?m=invalid`);
  const admin = /^[a-z]{1,30}$/.test(slug) ? await hostBySlug(slug) : null;
  const host = admin && admin.hours ? admin : null;
  const db = sql();
  // A CPP member's booking page: the lead is theirs, and Labb is told.
  const member = !host && slug ? await memberBySlug(slug) : null;
  if (member) {
    if (!member.hours) return go(req, `${back}?m=taken`);
    const who = member.clinic ? `${member.name} (${member.clinic})` : member.name;
    let [ml] = await db<LeadRow[]>`select * from leads where lower(email) = ${v.email} and owner = 'partner' and partner_id = ${member.id} and not archived order by created_at desc limit 1`;
    const mtoken = ml?.book_token || newToken();
    if (ml) {
      [ml] = await db<LeadRow[]>`update leads set book_token = ${mtoken}, meeting_host = ${member.id}, accepted_at = coalesce(accepted_at, now()),
        accepted_by = coalesce(accepted_by, ${member.id}), company = coalesce(company, ${v.company}), updated_at = now() where id = ${ml.id} returning *`;
    } else {
      const [dupe] = await db<{ id: string }[]>`select id from leads where lower(email) = ${v.email} and not archived order by created_at desc limit 1`;
      [ml] = await db<LeadRow[]>`
        insert into leads (type, segment, first_name, last_name, email, phone, company, message, page, data, owner, partner_id, passed_at, passed_by, accepted_at, accepted_by, book_token, meeting_host)
        values ('meeting-request', 'other', ${v.first}, ${v.last || null}, ${v.email}, ${v.phone || null}, ${v.company}, ${v.notes || null}, ${back},
          ${db.json(dupe ? { possibleDuplicateOf: dupe.id } : {})}, 'partner', ${member.id}, now(), ${member.id}, now(), ${member.id}, ${mtoken}, ${member.id}) returning *`;
      await logLeadEvent(ml.id, "received", `Booked a call from ${who}'s CPP scheduling link`, null);
      if (dupe) await logLeadEvent(ml.id, "note", `Possible duplicate of lead #${dupe.id} (same email).`, null);
      await sendMail(cppEmail, `CPP member booked a call: ${v.company} (${who})`,
        emailLayout("A prospect booked a call with a CPP member", `<p><strong>${esc(v.first)} ${esc(v.last)}</strong>, ${esc(v.company)} booked a call with <strong>${esc(who)}</strong> from their scheduling link.${dupe ? ` Possible duplicate of lead #${esc(dupe.id)}.` : ""}</p>`,
          { href: absoluteUrl(`/admin/leads/${ml.id}`), label: "Open the lead" }),
        `${v.first} ${v.last}, ${v.company} booked a call with ${who}. ${absoluteUrl(`/admin/leads/${ml.id}`)}`).catch(() => false);
    }
    const r = await bookMeeting(ml, mtoken, field(fd, "start", 40), v.notes || null, v.phone);
    if (r !== "booked") return go(req, `${back}?m=${r}`);
    await linkVisitor((await cookies()).get("labb_v")?.value, v.email, ml.id, "form").catch(() => {});
    return go(req, `/meet/${mtoken}?m=booked`);
  }
  const hostId = host ? host.id : null;
  // Existing clients book support calls here too. They go on the Meetings page only, never the Leads page:
  // their lead is marked as an existing client (the Leads page leaves those out).
  const [known] = await db<{ yes: boolean }[]>`select lead_email_is_client(${v.email}) as yes`;
  const client = field(fd, "purpose", 10) === "client" || known.yes;
  let [lead] = await db<LeadRow[]>`select * from leads where lower(email) = ${v.email} and owner = 'labb' and not archived order by existing_client desc, created_at desc limit 1`;
  const token = lead?.book_token || newToken();
  if (lead && known.yes && !lead.existing_client) {
    // A Fastest Labs or CPP member email on an older, untagged lead: tag it so it leaves the Leads page.
    await db`update leads set existing_client = true, status = 'existing-client', updated_at = now() where id = ${lead.id}`;
    await logLeadEvent(lead.id, "existing-client", "Tagged as an existing client when they booked a call (Fastest Labs or CPP member email)", null);
  }
  if (lead) {
    [lead] = await db<LeadRow[]>`update leads set book_token = ${token}, accepted_at = coalesce(accepted_at, now()),
      meeting_host = ${hostId ?? lead.meeting_host ?? null}, company = coalesce(company, ${v.company}), updated_at = now() where id = ${lead.id} returning *`;
  } else {
    [lead] = await db<LeadRow[]>`
      insert into leads (type, segment, first_name, last_name, email, phone, company, message, page, data, owner, accepted_at, book_token, meeting_host, existing_client, status)
      values ('meeting-request', 'other', ${v.first}, ${v.last || null}, ${v.email}, ${v.phone || null}, ${v.company}, ${v.notes || null}, ${back},
        ${db.json(client ? { supportCall: true } : {})}, 'labb', now(), ${token}, ${hostId}, ${client}, ${client ? "existing-client" : "new"}) returning *`;
    await logLeadEvent(lead.id, "received", `${client ? "Existing client booked a support call" : "Booked a call"} from the scheduling link${host ? ` for ${host.name}` : ""}`, null);
  }
  const r = await bookMeeting(lead, token, field(fd, "start", 40), v.notes || null, v.phone);
  if (r !== "booked") return go(req, `${back}?m=${r}`);
  await linkVisitor((await cookies()).get("labb_v")?.value, v.email, lead.id, "form").catch(() => {});
  return go(req, `/meet/${token}?m=booked`);
}
