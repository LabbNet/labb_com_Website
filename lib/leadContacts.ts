import "server-only";
import { sql } from "@/lib/db";
import { logLeadEvent } from "@/lib/leads";

// Additional contacts on a lead. The lead's own name, email and phone are the primary contact (quotes,
// sequences and meeting emails go there); "Make primary" swaps an additional contact in.
export type LeadContact = { id: string; lead_id: string; first_name: string | null; last_name: string | null; title: string | null; email: string | null; phone: string | null; added_by_name: string | null; created_at: Date };
type Actor = { id: string; name: string };

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
export const contactName = (c: Pick<LeadContact, "first_name" | "last_name" | "email">) => [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Contact";

export async function contactsFor(leadIds: (string | number)[]) {
  if (!leadIds.length) return [] as LeadContact[];
  return sql()<LeadContact[]>`select id, lead_id, first_name, last_name, title, email, phone, added_by_name, created_at from lead_contacts
    where lead_id = any(${leadIds.map(String)}) order by created_at`;
}

export type ContactInput = { first: string; last: string; title: string; email: string; phone: string };
export function readContact(fd: FormData): ContactInput {
  const v = (k: string, n: number) => String(fd.get(k) ?? "").trim().slice(0, n);
  return { first: v("c_first", 80), last: v("c_last", 80), title: v("c_title", 120), email: v("c_email", 200).toLowerCase(), phone: v("c_phone", 40) };
}

export async function addContact(leadId: string, c: ContactInput, actor: Actor) {
  if (!c.first && !c.email) return { error: "Enter at least a name or an email." };
  if (c.email && !EMAIL.test(c.email)) return { error: "That email address doesn't look right." };
  const db = sql();
  if (c.email) {
    const [dupe] = await db`select 1 from leads where id = ${leadId} and lower(email) = ${c.email}
      union all select 1 from lead_contacts where lead_id = ${leadId} and lower(email) = ${c.email}`;
    if (dupe) return { error: `${c.email} is already a contact on this record.` };
  }
  await db`insert into lead_contacts (lead_id, first_name, last_name, title, email, phone, added_by, added_by_name)
    values (${leadId}, ${c.first || null}, ${c.last || null}, ${c.title || null}, ${c.email || null}, ${c.phone || null}, ${actor.id}, ${actor.name})`;
  // A contact added to an existing client's record makes that email an existing client too (trigger rule).
  await logLeadEvent(leadId, "note", `Contact added: ${contactName({ first_name: c.first, last_name: c.last, email: c.email })}${c.title ? `, ${c.title}` : ""}${c.email ? ` <${c.email}>` : ""}${c.phone ? ` ${c.phone}` : ""}`, actor);
  await db`update leads set updated_at = now() where id = ${leadId}`;
  return { ok: true as const };
}

export async function updateContact(leadId: string, contactId: string, c: ContactInput, actor: Actor) {
  if (!/^\d+$/.test(contactId)) return { error: "That contact wasn't found." };
  if (!c.first && !c.email) return { error: "Enter at least a name or an email." };
  if (c.email && !EMAIL.test(c.email)) return { error: "That email address doesn't look right." };
  const rows = await sql()`update lead_contacts set first_name = ${c.first || null}, last_name = ${c.last || null}, title = ${c.title || null}, email = ${c.email || null}, phone = ${c.phone || null}
    where id = ${contactId} and lead_id = ${leadId} returning id`;
  if (!rows.length) return { error: "That contact wasn't found." };
  await logLeadEvent(leadId, "note", `Contact edited: ${contactName({ first_name: c.first, last_name: c.last, email: c.email })}${c.email ? ` <${c.email}>` : ""}`, actor);
  return { ok: true as const };
}

export async function removeContact(leadId: string, contactId: string, actor: Actor) {
  if (!/^\d+$/.test(contactId)) return { error: "That contact wasn't found." };
  const [c] = await sql()<LeadContact[]>`delete from lead_contacts where id = ${contactId} and lead_id = ${leadId} returning *`;
  if (!c) return { error: "That contact wasn't found." };
  await logLeadEvent(leadId, "note", `Contact removed: ${contactName(c)}${c.email ? ` <${c.email}>` : ""}`, actor);
  return { ok: true as const, name: contactName(c) };
}

// Swap an additional contact in as the primary. The old primary becomes an additional contact.
export async function makePrimary(leadId: string, contactId: string, actor: Actor) {
  if (!/^\d+$/.test(contactId)) return { error: "That contact wasn't found." };
  const db = sql();
  const [c] = await db<LeadContact[]>`select * from lead_contacts where id = ${contactId} and lead_id = ${leadId}`;
  if (!c) return { error: "That contact wasn't found." };
  if (!c.email) return { error: "Add an email for this contact first. The primary contact needs one." };
  const [l] = await db<{ first_name: string | null; last_name: string | null; email: string; phone: string | null }[]>`select first_name, last_name, email, phone from leads where id = ${leadId}`;
  const [oldPerson] = await db<{ title: string | null }[]>`select title from crm_people where key = ${l.email.toLowerCase()}`;
  await db.begin(async (tx) => {
    await tx`update leads set first_name = ${c.first_name}, last_name = ${c.last_name}, email = ${c.email}, phone = ${c.phone}, updated_at = now() where id = ${leadId}`;
    await tx`update lead_contacts set first_name = ${l.first_name}, last_name = ${l.last_name}, email = ${l.email}, phone = ${l.phone}, title = ${oldPerson?.title ?? null} where id = ${c.id}`;
    await tx`insert into crm_people (key, title) values (${c.email!.toLowerCase()}, ${c.title}) on conflict (key) do update set title = coalesce(crm_people.title, excluded.title), updated_at = now()`;
  });
  await logLeadEvent(leadId, "note", `Primary contact changed from ${[l.first_name, l.last_name].filter(Boolean).join(" ") || l.email} <${l.email}> to ${contactName(c)} <${c.email}>. Quotes, emails and meeting invites now go to ${c.email}.`, actor);
  return { ok: true as const, email: c.email };
}
