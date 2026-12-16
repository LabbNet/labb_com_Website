import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { sql } from "@/lib/db";
import { FORM_LABELS } from "@/lib/analytics";
import { findLeads, partnerOptions, type LeadFilters } from "@/lib/leadQuery";
import { leadName, isLpp } from "@/lib/leads";
import { openDupeCount } from "@/lib/dupes";
import { MergeBar } from "@/components/MergeBar";
import { LEAD_STATUSES, SEGMENTS, segmentLabel, statusLabel } from "@/lib/segments";

export const metadata: Metadata = { title: "Leads", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminLeads({ searchParams }: { searchParams: Promise<LeadFilters> }) {
  const admin = await requireAdmin("/admin/leads");
  const raw = (await searchParams) as LeadFilters & { all?: string };
  // James's default view: open Labb leads only. Any filter (or "Show all leads") replaces it.
  const [me] = await sql()<{ superadmin: boolean }[]>`select superadmin from members where id = ${admin.id}`;
  const myDefault = !!me?.superadmin && !Object.keys(raw).length;
  const { all: _all, ...given } = raw;
  void _all;
  const f: LeadFilters = myDefault ? { owner: "labb", status: "open" } : given;
  const [allRows, partners, counts, flash, dupRows, review, clients] = await Promise.all([
    findLeads(f),
    partnerOptions(),
    sql()<{ segment: string; n: number; fresh: number }[]>`
      select segment, count(*)::int as n, count(*) filter (where status = 'new')::int as fresh from leads where not archived and not existing_client and status <> 'not-qualified' group by segment`,
    readFlash(),
    sql()<{ email: string; n: number }[]>`select lower(email) as email, count(*)::int as n from leads group by lower(email) having count(*) > 1`,
    openDupeCount(),
    sql()<{ n: number }[]>`select count(*)::int as n from leads where existing_client and not archived`.then((r) => r[0].n),
  ]);
  // People who filled in a form more than once: flagged in the list and filterable, merged from the lead page.
  const dupCount = new Map(dupRows.map((d) => [d.email, d.n]));
  const showDups = (f as Record<string, string | undefined>).dups === "1";
  const rows = showDups ? allRows.filter((l) => dupCount.has(l.email.toLowerCase())) : allRows;
  // Next booked call for each lead in the list (Labb or CPP member host).
  const mtgRows = rows.length ? await sql()<{ lead_id: string; starts_at: Date; host: string }[]>`
    select distinct on (g.lead_id) g.lead_id, g.starts_at, m.name as host from lead_meetings g join members m on m.id = g.host_id
    where g.lead_id = any(${rows.map((l) => String(l.id))}) and g.status = 'booked' and g.ends_at > now()
    order by g.lead_id, g.starts_at` : [];
  const nextMtg = new Map(mtgRows.map((g) => [String(g.lead_id), g]));
  const mtgWhen = (d: Date) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  // Forms this person completed: this lead plus every submission merged into it.
  const forms = (l: { data?: unknown }) => 1 + (((l.data as { merged_from?: unknown[] } | null)?.merged_from?.length) || 0);
  const bySeg = Object.fromEntries(counts.map((c) => [c.segment, c]));
  const total = counts.reduce((a, c) => a + c.n, 0);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <AdminBar title="Website leads" current="/admin/leads" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap">
          <Flash flash={flash} />
          <div className="leads-top">
            {review > 0 ? <Link href="/admin/leads/duplicates" className="dup-alert"><strong>{review}</strong> possible {review === 1 ? "duplicate" : "duplicates"} to review</Link> : <Link href="/admin/leads/duplicates" className="fine">Possible duplicates</Link>}
            <span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href="/admin/leads/board" className="btn btn-outline btn-sm">Swim lanes</Link>
              <Link href="/admin/leads/new" className="btn btn-outline btn-sm">+ Add a lead</Link>
            </span>
          </div>
          <div className="stats" style={{ marginBottom: 22 }}>
            <div><strong>{total}</strong><span>Open leads</span></div>
            {SEGMENTS.filter((s) => s.value !== "other").map((s) => (
              <div key={s.value}>
                <strong>{bySeg[s.value]?.n || 0}</strong>
                <span>{s.short}{bySeg[s.value]?.fresh ? ` (${bySeg[s.value].fresh} new)` : ""}</span>
              </div>
            ))}
          </div>

          <form method="get" className="admin-search">
            <input name="q" defaultValue={f.q} placeholder="Search name, email, organization or state" aria-label="Search leads" />
            <select name="segment" defaultValue={f.segment || ""} aria-label="Segment">
              <option value="">All segments</option>
              {SEGMENTS.map((s) => <option key={s.value} value={s.value}>{s.short}</option>)}
            </select>
            <select name="type" defaultValue={f.type || ""} aria-label="Form">
              <option value="">Any form</option>
              {Object.entries(FORM_LABELS).map(([v, l]) => <option key={v} value={v}>{v === "early-access" ? "LabbHR beta (early access)" : l}</option>)}
            </select>
            <select name="owner" defaultValue={f.owner || ""} aria-label="Owner">
              <option value="">Any owner</option>
              <option value="labb">Labb owned</option>
              <option value="partner">Passed to partner</option>
            </select>
            <select name="partner" defaultValue={f.partner || ""} aria-label="Partner">
              <option value="">Any partner</option>
              {partners.map((p) => <option key={p.id} value={p.id}>{p.clinic || p.name}</option>)}
            </select>
            <select name="status" defaultValue={f.status || ""} aria-label="Status">
              <option value="">Any status</option>
              <option value="open">Open (not won, lost or closed)</option>
              {LEAD_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <select name="archived" defaultValue={f.archived || ""} aria-label="Archived">
              <option value="">Open</option>
              <option value="yes">Archived</option>
              <option value="all">Open and archived</option>
            </select>
            <select name="client" defaultValue={f.client || ""} aria-label="Existing clients">
              <option value="">Prospects</option>
              <option value="yes">Existing clients{clients ? ` (${clients})` : ""}</option>
              <option value="all">Prospects and existing clients</option>
            </select>
            <label className="fine" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><input type="checkbox" name="dups" value="1" defaultChecked={showDups} /> Duplicates only{dupRows.length ? ` (${dupRows.length})` : ""}</label>
            <button className="btn btn-outline-dark" type="submit">Filter</button>
            <a className="btn btn-outline" href={`/api/admin/leads/export${qs ? `?${qs}` : ""}`}>Export CSV</a>
          </form>

          <form id="merge-form" action="/api/admin/leads/merge-many" method="post">
          <input type="hidden" name="back" value={`/admin/leads${qs ? `?${qs}` : ""}`} />
          {myDefault && <p className="fine" style={{ textAlign: "left", margin: "8px 0 0" }}>Showing open Labb leads, your default view. <Link href="/admin/leads?all=1">Show all leads</Link></p>}
          <MergeBar />
          <div className="compare-wrap" style={{ marginTop: 12 }}>
            <table className="compare admin-table leads-table">
              <thead>
                <tr>
                  <th scope="col" className="mg-col"><span className="visually-hidden">Select to merge</span></th>
                  <th scope="col" style={{ textAlign: "left" }}>Lead</th>
                  <th scope="col" className="lt-seg">Segment</th>
                  <th scope="col" className="lt-own">Owner</th>
                  <th scope="col">Status</th>
                  <th scope="col">Meeting</th>
                  <th scope="col">Received</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id} className={l.status === "won" ? "lead-won" : undefined}>
                    <td className="mg-col"><input type="checkbox" name="ids" value={l.id} aria-label={`Select ${leadName(l)} to merge`} data-name={`#${l.id} ${leadName(l)}${l.email ? ` (${l.email})` : ""}`} data-created={new Date(l.created_at).getTime()} /></td>
                    <th scope="row">
                      <Link href={`/admin/leads/${l.id}`}>{leadName(l)}</Link>
                      {isLpp(l) && <span className="lpp-tag" title="Labb Premier Partner Program request: a new or soon-to-open clinic" style={{ marginLeft: 8 }}>Premier Partner</span>}
                      {l.archived && <span className="tag plain" style={{ marginLeft: 8 }}>Archived</span>}
                      {l.existing_client && l.status !== "existing-client" && <span className="tag plain client-tag" style={{ marginLeft: 8 }}>Existing client</span>}
                      {forms(l) > 1 && <span className="form-count" title={`${forms(l)} forms completed by this person`} aria-label={`${forms(l)} forms completed`}>{forms(l)}</span>}
                      {dupCount.has(l.email.toLowerCase()) && <span className="dup-badge" title="This person has another lead with the same email. Check both and merge.">{dupCount.get(l.email.toLowerCase())} leads, same email</span>}
                      <span className="sub">{[l.company, l.email, l.state].filter(Boolean).join(" · ")}</span>
                      {l.products && <span className="sub">Interested in: {l.products}</span>}
                      <span className="sub lt-mobile">{segmentLabel(l.segment)} · {l.owner === "partner" ? (l.partner_clinic || l.partner_name || "Partner") : "Labb"}</span>
                    </th>
                    <td className="lt-seg">{segmentLabel(l.segment)}</td>
                    <td className="lt-own">{l.owner === "partner" ? (l.partner_clinic || l.partner_name || "Partner") : "Labb"}</td>
                    <td><span className={`status s-${l.status}`}>{statusLabel(l.status)}</span></td>
                    <td className="lt-mtg">{(() => {
                      const g = nextMtg.get(String(l.id));
                      return g ? <span title={`With ${g.host}`}><strong>{mtgWhen(g.starts_at)} ET</strong><span className="sub">with {g.host.split(" ")[0]}</span></span> : <span className="fine">None</span>;
                    })()}</td>
                    <td>{fmtDate(l.created_at)}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={7}>No leads match.</td></tr>}
              </tbody>
            </table>
          </div>
          </form>
          {rows.length === 500 && <p className="fine">Showing the newest 500. Narrow the filters or export to see more.</p>}
        </div>
      </section>
    </>
  );
}
