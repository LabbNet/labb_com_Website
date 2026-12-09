import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { EMPLOYER_TYPES, groupSegment, isGroup, isKey, isKind, isStage, keyHref, upsertPerson } from "@/lib/crm";
import { logLeadEvent, saveLead, type LeadRow } from "@/lib/leads";
import { emailBookingInvite, newToken } from "@/lib/meetings";
import { LEAD_SOURCES } from "@/lib/segments";

// Admin CRM actions on one person: log activity, complete tasks, set owner, stage, tags and follow-up.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/crm");
  if (!(await sameOrigin())) return go(req, "/admin/crm");
  const fd = await req.formData();
  const key = field(fd, "key", 260).toLowerCase();
  const action = field(fd, "action", 20);
  if (!isKey(key)) return go(req, "/admin/crm");
  const back = keyHref(key);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const db = sql();

  if (action === "log") {
    const kind = field(fd, "kind", 20);
    const body = field(fd, "body", 5000).trim();
    const due = field(fd, "due", 10);
    if (!isKind(kind) || !body) {
      await flash("Write something to log.", "error");
      return go(req, back);
    }
    await db`insert into crm_activities (key, kind, body, due_at, author_id)
      values (${key}, ${kind}, ${body}, ${kind === "task" && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null}, ${admin.id})`;
    await db`insert into crm_people (key) values (${key}) on conflict do nothing`;
    // Logging a call, email or meeting moves a brand new record to Contacted.
    if (kind === "call" || kind === "email" || kind === "meeting") await db`update crm_people set stage = 'contacted', updated_at = now() where key = ${key} and stage = 'new'`;
    await flash(`${kind === "task" ? "Task added" : "Logged"}.`);
  } else if (action === "done" || action === "reopen") {
    const id = field(fd, "id", 20);
    if (/^\d+$/.test(id)) await db`update crm_activities set done_at = ${action === "done" ? new Date() : null} where id = ${id} and key = ${key} and kind = 'task'`;
  } else if (action === "delete") {
    const id = field(fd, "id", 20);
    // Admins can remove their own entries only; everyone else's stay as the record.
    if (/^\d+$/.test(id)) await db`delete from crm_activities where id = ${id} and key = ${key} and author_id = ${admin.id}`;
  } else if (action === "update") {
    const owner = field(fd, "owner", 40);
    const stage = field(fd, "stage", 30);
    const follow = field(fd, "follow_up", 10);
    const tags = [...new Set(field(fd, "tags", 500).split(",").map((t) => t.trim().toLowerCase().replace(/[^a-z0-9 &/-]/g, "").slice(0, 30)).filter(Boolean))].slice(0, 15);
    const [valid] = owner ? await db`select 1 from members where id::text = ${owner} and role = 'admin'` : [true];
    await upsertPerson(key, {
      owner_id: owner && valid ? owner : null,
      stage: isStage(stage) ? stage : undefined,
      tags,
      follow_up_at: /^\d{4}-\d{2}-\d{2}$/.test(follow) ? follow : null,
    });
    await flash("Record updated.");
  } else if (action === "details") {
    // Edits the person everywhere they're on file: contact rows, leads, and the CRM's own fields.
    const v = (k: string, n = 160) => field(fd, k, n).trim();
    const has = (k: string) => fd.has(k);
    const industry = EMPLOYER_TYPES.includes(v("industry", 60)) ? v("industry", 60) : null;
    const state = v("state", 2).toUpperCase() || null;
    const email = key.startsWith("loc:") ? null : key;
    const locId = key.startsWith("loc:") ? key.slice(4) : null;
    if (has("company")) {
      const f = { first_name: v("first_name", 80) || null, last_name: v("last_name", 80) || null, company: v("company") || null, phone: v("phone", 40) || null,
        address: v("address") || null, address2: v("address2") || null, city: v("city", 80) || null, state, zip: v("zip", 10) || null };
      if (email) await db`update contact_imports set ${db(f)}, updated_at = now() where lower(email) = ${email}`;
      else if (locId && /^\d+$/.test(locId)) await db`update contact_imports set ${db(f)}, updated_at = now() where id = ${locId}`;
      if (email) await db`update leads set first_name = ${f.first_name}, last_name = ${f.last_name}, company = ${f.company}, phone = ${f.phone}, city = ${f.city}, state = ${f.state}, updated_at = now() where lower(email) = ${email}`;
    }
    if (email) await db`update leads set industry = ${industry}, updated_at = now() where lower(email) = ${email} and segment = 'employer'`;
    await db`insert into crm_people (key) values (${key}) on conflict do nothing`;
    await db`update crm_people set industry = ${industry}, title = ${v("title", 120) || null}, website = ${v("website", 200) || null},
      employees = ${v("employees", 30) || null}, locations = ${v("locations", 30) || null}, updated_at = now() where key = ${key}`;
    await db`insert into crm_activities (key, kind, body, author_id) values (${key}, 'note', ${"Edited the record details."}, ${admin.id})`;
    await flash("Details saved.");
  } else if (action === "book-link") {
    // One click: email this person a link to book a discovery call on the admin's calendar.
    // Creates a lead first if they don't have one, since bookings live on leads.
    const email = key.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { await flash("This record has no email address.", "error"); return go(req, back); }
    let [lead] = await db<LeadRow[]>`select * from leads where lower(email) = ${email} and not archived order by created_at desc limit 1`;
    if (!lead) {
      const g = field(fd, "group", 20);
      const group = isGroup(g) && g !== "other" && g !== "priority" ? g : "employer";
      const [c] = await db<Record<string, string | null>[]>`select * from contact_imports where lower(email) = ${email} order by updated_at desc limit 1`;
      const id = await saveLead({
        type: "manual", segment: groupSegment(group) as never, email,
        firstName: c?.first_name || "", lastName: c?.last_name || "", company: c?.company || undefined, phone: c?.phone || undefined,
        city: c?.city || undefined, state: c?.state || undefined,
        details: { source: "Other" }, submittedAt: new Date().toISOString(),
      } as never);
      await db`update leads set notified = true where id = ${id}`;
      await logLeadEvent(id, "received", `Created from the CRM by ${admin.name} to send a discovery call link`, { id: admin.id, name: admin.name });
      await db`insert into crm_people (key) values (${email}) on conflict do nothing`;
      [lead] = await db<LeadRow[]>`select * from leads where id = ${id}`;
    }
    if (lead.owner !== "labb") {
      await db`update leads set owner = 'labb', partner_id = null, accepted_at = null, accepted_by = null, updated_at = now() where id = ${lead.id}`;
      await logLeadEvent(lead.id, "returned", "Taken back to Labb to send a discovery call link", { id: admin.id, name: admin.name });
    }
    const [host] = await db<{ id: string; name: string; email: string; hours: number }[]>`
      select m.id, m.name, m.email, (select count(*)::int from meeting_hours h where h.member_id = m.id) as hours from members m where m.id = ${admin.id}`;
    const token = lead.book_token || newToken();
    await db`update leads set accepted_at = coalesce(accepted_at, now()), accepted_by = coalesce(accepted_by, ${admin.id}), meeting_host = ${host.id},
      book_token = ${token}, status = case when status = 'new' then 'contacted' else status end, updated_at = now() where id = ${lead.id}`;
    const sent = await emailBookingInvite(lead, host, token, false);
    await logLeadEvent(lead.id, "prospect_emailed", sent ? `Discovery call link sent to ${lead.email}` : `Discovery call link to ${lead.email} did not send`, { id: admin.id, name: admin.name });
    if (sent) await db`insert into crm_activities (key, kind, body, author_id) values (${email}, 'email', ${"Sent a discovery call link."}, ${admin.id})`.catch(() => {});
    await flash(!sent ? `The email to ${lead.email} didn't send. Check the email settings.`
      : host.hours === 0 ? `Link sent to ${lead.email}, but you have no meeting hours set, so there are no times to pick. Set them under Sales, Meetings.`
      : `Discovery call link sent to ${lead.email}.`, sent && host.hours > 0 ? "ok" : "error");
  } else if (action === "convert") {
    const group = field(fd, "group", 20);
    const source = field(fd, "source", 40);
    const industry = EMPLOYER_TYPES.includes(field(fd, "industry", 60)) ? field(fd, "industry", 60) : undefined;
    const locId = key.startsWith("loc:") ? key.slice(4) : null;
    const email = (locId ? field(fd, "email", 254) : key).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { await flash("Enter a valid email address to convert this record.", "error"); return go(req, back); }
    if (!isGroup(group) || group === "other" || !LEAD_SOURCES.includes(source)) { await flash("Choose the type of business and the source.", "error"); return go(req, back); }
    const [open] = await db<{ id: string }[]>`select id from leads where lower(email) = ${email} and not archived order by created_at desc limit 1`;
    if (open) { await flash("This person already has a lead."); return go(req, `/admin/leads/${open.id}`); }
    const [c] = locId
      ? await db<Record<string, string | null>[]>`select * from contact_imports where id = ${/^\d+$/.test(locId) ? locId : "0"}`
      : await db<Record<string, string | null>[]>`select * from contact_imports where lower(email) = ${email} order by updated_at desc limit 1`;
    const [mem] = await db<{ name: string; clinic: string | null; phone: string | null; city: string | null; state: string | null }[]>`select name, clinic, phone, city, state from members where lower(email) = ${email}`;
    const [first, ...rest] = (mem?.name || "").split(" ");
    const id = await saveLead({
      type: "manual", segment: groupSegment(group) as never, email,
      firstName: c?.first_name || first || "", lastName: c?.last_name || rest.join(" ") || "",
      company: c?.company || mem?.clinic || undefined, phone: c?.phone || mem?.phone || undefined,
      city: c?.city || mem?.city || undefined, state: c?.state || mem?.state || undefined, industry,
      details: { source, ...(c?.address ? { address1: c.address } : {}), ...(c?.address2 ? { address2: c.address2 } : {}), ...(c?.zip ? { zip: c.zip } : {}) },
      submittedAt: new Date().toISOString(),
    } as never);
    await db`update leads set notified = true where id = ${id}`;
    await logLeadEvent(id, "received", `Converted from the CRM by ${admin.name}. Source: ${source}`, { id: admin.id, name: admin.name });
    // A location without an email takes the new email, and its CRM history moves with it.
    if (locId) {
      await db`update contact_imports set email = ${email}, updated_at = now() where id = ${locId}`;
      await db`update crm_activities set key = ${email} where key = ${key}`;
      const [had] = await db`select 1 from crm_people where key = ${email}`;
      if (!had) await db`update crm_people set key = ${email} where key = ${key}`;
    }
    await db`insert into crm_people (key) values (${email}) on conflict do nothing`;
    if (industry) await db`update crm_people set industry = ${industry}, updated_at = now() where key = ${email}`;
    await db`update crm_people set stage = 'qualified', updated_at = now() where key = ${email} and stage = 'new'`;
    await db`insert into crm_activities (key, kind, body, author_id) values (${email}, 'note', ${"Converted to a lead."}, ${admin.id})`;
    await flash("Converted to a lead.");
    return go(req, `/admin/leads/${id}`);
  }
  return go(req, back);
}
