import "server-only";
import { sql } from "@/lib/db";
import { FORM_LABELS } from "@/lib/analytics";

// Every record a website form created (the leads table), filterable by form and sortable by any column.
export const FORM_SORTS = {
  date: "l.created_at",
  form: "l.type",
  name: "nullif(lower(trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,''))), '')",
  company: "nullif(lower(trim(coalesce(l.company,''))), '')",
  email: "lower(l.email)",
  state: "nullif(lower(trim(coalesce(l.state,''))), '')",
  segment: "l.segment",
  status: "l.status",
} as const;
export type FormSort = keyof typeof FORM_SORTS;
export const isFormSort = (s: string | undefined): s is FormSort => !!s && s in FORM_SORTS;
export const formLabel = (t: string) => FORM_LABELS[t] || t.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export type FormRecord = {
  id: string; created_at: Date; type: string; first_name: string | null; last_name: string | null; company: string | null;
  email: string; phone: string | null; state: string | null; segment: string; status: string; archived: boolean; existing_client: boolean;
  page: string | null; resource: string | null; message: string | null;
};

export async function formRecords(o: { form?: string; sort?: string; dir?: string; q?: string }, limit = 2000) {
  const db = sql();
  const form = /^[a-z-]{2,40}$/.test(o.form || "") ? o.form! : "";
  const sort = isFormSort(o.sort) ? o.sort : "date";
  const dir = o.dir === "asc" ? "asc" : o.dir === "desc" ? "desc" : sort === "date" ? "desc" : "asc";
  const q = (o.q || "").toLowerCase().slice(0, 80);
  const like = `%${q}%`;
  const rows = await db<FormRecord[]>`
    select l.id, l.created_at, l.type, l.first_name, l.last_name, l.company, l.email, l.phone, l.state, l.segment, l.status,
      l.archived, l.existing_client, l.page, l.resource, l.message
    from leads l
    where true
      ${form ? db`and l.type = ${form}` : db``}
      ${q ? db`and (lower(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')) like ${like} or lower(l.email) like ${like} or lower(coalesce(l.company,'')) like ${like})` : db``}
    order by ${db.unsafe(FORM_SORTS[sort])} ${db.unsafe(dir)} nulls last, l.created_at desc
    limit ${limit}`;
  return { rows, form, sort, dir: dir as "asc" | "desc", q: o.q || "" };
}

export const formCounts = () =>
  sql()<{ type: string; n: number; last: Date }[]>`select type, count(*)::int as n, max(created_at) as last from leads group by type order by count(*) desc`;
