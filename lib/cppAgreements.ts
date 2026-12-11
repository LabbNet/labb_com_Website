import "server-only";
import { sql } from "@/lib/db";

// Signed CPP agreements kept in Google Drive (PandaDoc: cpp_pandadoc_contracts, Jotform Sign reseller
// agreements: cpp_jotform_contracts). Matched ones are linked on the member's Contracts.

async function attach(memberId: string) {
  const db = sql();
  await db`
    insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
    select p.member_id, p.title, 'application/pdf', p.size_bytes, null, p.drive_url,
           'Signed in PandaDoc on ' || to_char(p.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive', p.signed_on::timestamptz + interval '12 hours'
    from cpp_pandadoc_contracts p
    where p.member_id = ${memberId} and not exists (select 1 from member_contracts c where c.member_id = p.member_id and c.external_url = p.drive_url)`;
  await db`
    insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
    select j.member_id, j.title, 'application/pdf', j.size_bytes, null, j.drive_url,
           'Fastest Labs Reseller Agreement signed in Jotform Sign on ' || to_char(j.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive', j.signed_on::timestamptz + interval '12 hours'
    from cpp_jotform_contracts j
    where j.member_id = ${memberId} and not exists (select 1 from member_contracts c where c.member_id = j.member_id and c.external_url = j.drive_url)`;
  // CPP start date: the first signed agreement, if earlier than what's set.
  await db`
    update members m set cpp_start_date = f.d from (
      select min(d) as d from (
        select signed_on as d from cpp_pandadoc_contracts where member_id = ${memberId}
        union all select signed_on from cpp_jotform_contracts where member_id = ${memberId}) x) f
    where m.id = ${memberId} and f.d is not null and (m.cpp_start_date is null or m.cpp_start_date > f.d)`;
}

// Admin links one unmatched agreement to a member.
export async function linkAgreement(source: string, key: string, memberId: string, adminId: string) {
  const db = sql();
  const [m] = await db<{ id: string; name: string }[]>`select id, name from members where id = ${memberId} and role = 'member'`;
  if (!m) return { error: "Pick a CPP member to link." };
  const rows = source === "jotform"
    ? await db<{ title: string }[]>`update cpp_jotform_contracts set member_id = ${m.id}, matched_by = 'admin' where drive_id = ${key} returning title`
    : await db<{ title: string }[]>`update cpp_pandadoc_contracts set member_id = ${m.id}, matched_by = 'admin' where pandadoc_id = ${key} returning title`;
  if (!rows[0]) return { error: "That agreement wasn't found." };
  await attach(m.id);
  await db`insert into member_events (member_id, actor_id, event, detail) values (${m.id}, ${adminId}, 'contract_pandadoc', ${`Linked ${rows[0].title} from Google Drive`})`;
  return { ok: true as const, title: rows[0].title, name: m.name };
}

// Re-match unlinked agreements by signer email against members' main and alternate emails.
export async function relinkAgreements() {
  const db = sql();
  const matched = await db<{ member_id: string }[]>`
    with emails as (
      select id as member_id, lower(email) as email from members where role = 'member'
      union select e.member_id, lower(e.email) from member_emails e join members m on m.id = e.member_id and m.role = 'member'
    ), p as (
      update cpp_pandadoc_contracts c set member_id = e.member_id, matched_by = 'email'
      from emails e where c.member_id is null and lower(c.partner_email) = e.email returning c.member_id
    ), j as (
      update cpp_jotform_contracts c set member_id = e.member_id, matched_by = 'email'
      from emails e where c.member_id is null and lower(c.partner_email) = e.email returning c.member_id
    )
    select member_id from p union select member_id from j`;
  for (const r of matched) await attach(r.member_id);
  return matched.length;
}
