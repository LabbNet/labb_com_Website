import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar } from "@/components/AdminBar";
import { fmtDate, requireAdmin } from "@/lib/admin";
import { formCounts, formLabel, formRecords, type FormSort } from "@/lib/formRecords";
import { segmentLabel, statusLabel } from "@/lib/segments";

export const metadata: Metadata = { title: "Form submissions", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type P = { form?: string; sort?: string; dir?: string; q?: string };

export default async function FormSubmissions({ searchParams }: { searchParams: Promise<P> }) {
  await requireAdmin("/admin/forms");
  const p = await searchParams;
  const [{ rows, form, sort, dir, q }, counts] = await Promise.all([formRecords(p), formCounts()]);
  const total = counts.reduce((a, c) => a + c.n, 0);
  const url = (o: Partial<P>) => {
    const s = new URLSearchParams(Object.entries({ form, sort, dir, q, ...o }).filter(([, v]) => v) as [string, string][]).toString();
    return `/admin/forms${s ? `?${s}` : ""}`;
  };
  const th = (key: FormSort, label: string) => {
    const on = sort === key;
    const next = on ? (dir === "asc" ? "desc" : "asc") : key === "date" ? "desc" : "asc";
    return (
      <th aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
        <Link href={url({ sort: key, dir: next })} className="sort-link">{label}{on ? (dir === "asc" ? " ▲" : " ▼") : ""}</Link>
      </th>
    );
  };
  const exportQs = new URLSearchParams(Object.entries({ form, sort, dir, q }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <AdminBar title="Form submissions" current="/admin/forms" />
      <section className="section">
        <div className="wrap">
          <p className="fine">Every record a website form created, including archived leads, existing clients and leads marked not qualified. Repeat submissions from the same email are folded into one record. Click a column to sort.</p>

          <div className="filter-chips" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "16px 0" }}>
            <Link href={url({ form: "" })} className={`btn ${!form ? "btn-dark" : "btn-outline"}`}>All forms ({total})</Link>
            {counts.map((c) => (
              <Link key={c.type} href={url({ form: c.type })} className={`btn ${form === c.type ? "btn-dark" : "btn-outline"}`}>
                {formLabel(c.type)} ({c.n})
              </Link>
            ))}
          </div>

          <form method="get" className="admin-search">
            {form && <input type="hidden" name="form" value={form} />}
            <input type="hidden" name="sort" value={sort} />
            <input type="hidden" name="dir" value={dir} />
            <input name="q" defaultValue={q} placeholder="Search name, email or organization" aria-label="Search" />
            <button className="btn btn-outline-dark" type="submit">Search</button>
            <a className="btn btn-outline" href={`/api/admin/forms/export${exportQs ? `?${exportQs}` : ""}`}>Export CSV</a>
          </form>

          <p className="fine">{rows.length} {rows.length === 1 ? "record" : "records"}{form ? ` from ${formLabel(form)}` : ""}{rows.length === 2000 ? " (showing the first 2,000; export for all)" : ""}</p>

          <div className="table-scroll">
            <table className="compare admin-table leads-table">
              <thead>
                <tr>
                  {th("date", "Received")}
                  {th("form", "Form")}
                  {th("name", "Name")}
                  {th("company", "Organization")}
                  {th("email", "Email")}
                  {th("state", "State")}
                  {th("segment", "Segment")}
                  {th("status", "Status")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.created_at)}</td>
                    <td>{formLabel(r.type)}{r.resource ? <span className="sub">{r.resource}</span> : null}</td>
                    <td><Link href={`/admin/leads/${r.id}`}>{[r.first_name, r.last_name].filter(Boolean).join(" ") || "(no name)"}</Link></td>
                    <td>{r.company}</td>
                    <td>{r.email}{r.phone ? <span className="sub">{r.phone}</span> : null}</td>
                    <td>{r.state}</td>
                    <td>{segmentLabel(r.segment)}</td>
                    <td>
                      {statusLabel(r.status)}
                      {r.archived ? <span className="sub">Archived</span> : null}
                      {r.existing_client ? <span className="sub">Existing client</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
