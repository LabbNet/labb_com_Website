import "server-only";
import { sql } from "@/lib/db";
import type { LeadRow } from "@/lib/leads";
import { isSegment, isStatus } from "@/lib/segments";

export type LeadFilters = { q?: string; segment?: string; owner?: string; partner?: string; status?: string; archived?: string; client?: string; type?: string };

// Extra options used only by lib/admin/leads searchLeads (the MCP lead search). Kept out of LeadFilters
// so the web list and CSV export, which pass raw query params, behave exactly as before.
// `from` is inclusive, `until` exclusive; both are already-validated dates. `memberPartners`: show the
// partner's name and clinic only while that account's role is 'member' (null for an admin or reader).
export type LeadRange = { from?: Date; until?: Date; memberPartners?: boolean };

// Shared by the admin lead list and the CSV export so both always show the same rows.
export async function findLeads(f: LeadFilters, limit = 500, x: LeadRange = {}) {
  const db = sql();
  const q = (f.q || "").toLowerCase().slice(0, 80);
  const like = `%${q}%`;
  const segment = isSegment(f.segment) ? f.segment : "";
  const status = isStatus(f.status) ? f.status : "";
  // "open": every status still being worked (not won, lost, not qualified or an existing client).
  const openOnly = f.status === "open";
  const owner = f.owner === "labb" || f.owner === "partner" ? f.owner : "";
  const partner = /^[0-9a-f-]{36}$/.test(f.partner || "") ? f.partner! : "";
  const type = /^[a-z-]{2,40}$/.test(f.type || "") ? f.type! : "";
  const archived = f.archived === "yes" ? true : f.archived === "all" ? null : false;
  // Existing clients and not-qualified leads are left out of the working list unless asked for.
  const client = f.client === "yes" || status === "existing-client" ? true : f.client === "all" ? null : false;

  return db<LeadRow[]>`
    select l.*, ${x.memberPartners
      ? db`case when m.role = 'member' then m.name end as partner_name, case when m.role = 'member' then m.clinic end as partner_clinic`
      : db`m.name as partner_name, m.clinic as partner_clinic`}
    from leads l left join members m on m.id = l.partner_id
    where true
      ${q ? db`and (lower(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')) like ${like} or lower(l.email) like ${like} or lower(coalesce(l.company,'')) like ${like} or lower(coalesce(l.state,'')) like ${like}
        or exists (select 1 from lead_contacts c where c.lead_id = l.id and (lower(coalesce(c.email,'')) like ${like} or lower(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) like ${like})))` : db``}
      ${segment ? db`and l.segment = ${segment}` : db``}
      ${status ? db`and l.status = ${status}` : openOnly ? db`and l.status not in ('won', 'lost', 'not-qualified', 'existing-client')` : db`and l.status <> 'not-qualified'`}
      ${type ? db`and l.type = ${type}` : db``}
      ${owner ? db`and l.owner = ${owner}` : db``}
      ${partner ? db`and l.partner_id = ${partner}` : db``}
      ${archived === null ? db`` : db`and l.archived = ${archived}`}
      ${client === null ? db`` : db`and l.existing_client = ${client}`}
      ${x.from ? db`and l.created_at >= ${x.from}` : db``}
      ${x.until ? db`and l.created_at < ${x.until}` : db``}
    order by l.created_at desc
    limit ${limit}`;
}

export async function partnerOptions() {
  return sql()<{ id: string; name: string; clinic: string | null; email: string }[]>`
    select id, name, clinic, email from members where role = 'member' and status <> 'disabled' and cpp_status = 'active' order by lower(coalesce(clinic, name))`;
}
