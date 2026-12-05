import "server-only";
import { sql } from "@/lib/db";
import { isQuoteStatus, QUOTE_STATUSES, quoteStatusLabel, type QuoteItem } from "@/lib/quotes";
import { clampLimit } from "@/lib/admin/leads";

// Read-only admin data for the MCP tools (quotes now; analytics, catalog and settings reads join later).
// Every query lists its columns: nothing here can return a password hash, token or session version.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isBigId = (v: unknown): v is string => typeof v === "string" && /^\d{1,18}$/.test(v);

export const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type QuoteSummary = {
  id: string;
  status: string;
  status_label: string;
  quoted_on: string;
  state: string | null;
  industry: string | null;
  total_cents: number;
  total: string;
  items: number;
  created_at: Date;
  member: { id: string; name: string; clinic: string | null };
  lead: { id: string; name: string; company: string | null };
};

export type QuoteSearch = { q?: string; status?: string; memberId?: string; limit?: number };

type QuoteRow = Omit<QuoteSummary, "member" | "lead" | "total" | "status_label"> & {
  member_id: string; member_name: string; member_clinic: string | null;
  lead_id: string; lead_name: string; lead_company: string | null;
};

/** Quotes newest first, as /admin/quotes lists them. Throws on an unknown status or a bad member id. */
export async function searchQuotes(s: QuoteSearch = {}): Promise<QuoteSummary[]> {
  const q = (s.q ?? "").trim().toLowerCase().slice(0, 80);
  const status = s.status ?? "";
  const memberId = s.memberId ?? "";
  if (status && !isQuoteStatus(status)) throw new Error(`status must be one of: ${QUOTE_STATUSES.map((x) => x.value).join(", ")}.`);
  if (memberId && !isUuid(memberId)) throw new Error("memberId must be a member id.");
  const like = `%${q}%`;
  const rows = await sql()<QuoteRow[]>`
    select q.id::text as id, q.status, to_char(q.quoted_on, 'YYYY-MM-DD') as quoted_on, q.state,
      coalesce(nullif(q.industry, ''), q.segment) as industry, q.total_cents, q.created_at,
      (select count(*)::int from member_quote_items i where i.quote_id = q.id) as items,
      m.id as member_id, m.name as member_name, m.clinic as member_clinic,
      l.id::text as lead_id, trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) as lead_name, l.company as lead_company
    from member_quotes q join members m on m.id = q.member_id join leads l on l.id = q.lead_id
    where (${status} = '' or q.status = ${status})
      and (${memberId} = '' or q.member_id::text = ${memberId})
      and (${q} = '' or lower(m.name) like ${like} or lower(coalesce(m.clinic, '')) like ${like}
        or lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like ${like}
        or lower(coalesce(l.company, '')) like ${like} or lower(coalesce(q.state, '')) like ${like})
    order by q.created_at desc, q.id desc
    limit ${clampLimit(s.limit)}`;
  return rows.map(toSummary);
}

function toSummary(r: QuoteRow): QuoteSummary {
  const { member_id, member_name, member_clinic, lead_id, lead_name, lead_company, ...rest } = r;
  return {
    ...rest,
    status_label: quoteStatusLabel(r.status),
    total: dollars(r.total_cents),
    member: { id: member_id, name: member_name, clinic: member_clinic },
    lead: { id: lead_id, name: lead_name, company: lead_company },
  };
}

export type QuoteDetail = Omit<QuoteSummary, "items" | "member" | "lead"> & {
  segment: string | null;
  notes: string | null;
  member: { id: string; name: string; clinic: string | null; email: string };
  lead: { id: string; name: string; company: string | null; email: string };
  items: (Omit<QuoteItem, "monthly_volume"> & { monthly_volume: number | null; line_cents: number; unit_price: string; line_total: string })[];
};

/** One quote with its line items, totals in cents and dollars, and who it is for. Null when not found. */
export async function getQuote(id: string): Promise<QuoteDetail | null> {
  if (!isBigId(id)) return null;
  const db = sql();
  const [r] = await db<(QuoteRow & { segment: string | null; notes: string | null; member_email: string; lead_email: string })[]>`
    select q.id::text as id, q.status, to_char(q.quoted_on, 'YYYY-MM-DD') as quoted_on, q.state,
      coalesce(nullif(q.industry, ''), q.segment) as industry, q.segment, q.notes, q.total_cents, q.created_at, 0 as items,
      m.id as member_id, m.name as member_name, m.clinic as member_clinic, m.email as member_email,
      l.id::text as lead_id, trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) as lead_name, l.company as lead_company,
      l.email as lead_email
    from member_quotes q join members m on m.id = q.member_id join leads l on l.id = q.lead_id
    where q.id = ${id}`;
  if (!r) return null;
  const { segment, notes, member_email, lead_email, ...row } = r;
  const items = await db<QuoteItem[]>`
    select product_name, sku, category, unit, quantity, unit_price_cents, monthly_volume
    from member_quote_items where quote_id = ${id} order by id`;
  const { items: _n, member, lead, ...base } = toSummary(row);
  void _n;
  return {
    ...base,
    segment,
    notes,
    member: { ...member, email: member_email },
    lead: { ...lead, email: lead_email },
    items: items.map((i) => ({
      ...i,
      line_cents: i.unit_price_cents * i.quantity,
      unit_price: dollars(i.unit_price_cents),
      line_total: dollars(i.unit_price_cents * i.quantity),
    })),
  };
}
