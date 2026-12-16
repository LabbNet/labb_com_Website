import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar } from "@/components/AdminBar";
import { fmtDate, requireAdmin } from "@/lib/admin";
import { sql } from "@/lib/db";
import { SURVEY_QUESTIONS, type SurveyRow } from "@/lib/surveys";

export const metadata: Metadata = { title: "Feedback surveys", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Post-call feedback survey results: averages and every survey sent.
export default async function Surveys({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdmin("/admin/surveys");
  const sp = await searchParams;
  const days = sp.days === "all" ? null : Number(sp.days) > 0 ? Math.min(Number(sp.days), 3650) : 90;
  const db = sql();
  const rows = await db<(SurveyRow & { company: string | null })[]>`
    select v.*, l.company from meeting_surveys v join leads l on l.id = v.lead_id
    ${days === null ? db`` : db`where v.sent_at > now() - make_interval(days => ${days})`}
    order by coalesce(v.submitted_at, v.sent_at) desc limit 500`;
  const answered = rows.filter((r) => r.submitted_at);
  const avg = (k: (typeof SURVEY_QUESTIONS)[number]["key"]) => {
    const v = answered.map((r) => r[k]).filter((x): x is number => typeof x === "number");
    return v.length ? { n: v.length, a: v.reduce((s, x) => s + x, 0) / v.length } : null;
  };

  return (
    <>
      <AdminBar title="Feedback surveys" current="/admin/meetings" />
      <section className="section" style={{ paddingTop: 28 }}>
        <div className="wrap">
          <div className="leads-top">
            <Link href="/admin/meetings" className="fine">← Meetings</Link>
            <form method="get" className="admin-search" style={{ margin: 0 }}>
              <select name="days" defaultValue={sp.days || "90"} aria-label="Period">
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
                <option value="365">Last 12 months</option>
                <option value="all">All time</option>
              </select>
              <button className="btn btn-outline-dark btn-sm" type="submit">Show</button>
            </form>
          </div>
          <p style={{ margin: "0 0 16px" }}>{rows.length} sent, {answered.length} answered{rows.length ? ` (${Math.round((answered.length / rows.length) * 100)}%)` : ""}. Send a survey from a lead&apos;s Meetings tab. Ratings are 1 (Poor) to 5 (Excellent).</p>
          <div className="sv-avg">
            {SURVEY_QUESTIONS.map((q) => {
              const r = avg(q.key);
              return <div key={q.key}><strong>{r ? r.a.toFixed(1) : "–"}</strong><span>{q.label}{r ? ` · ${r.n} ${r.n === 1 ? "rating" : "ratings"}` : ""}</span></div>;
            })}
          </div>
          <div className="hero-card" style={{ overflowX: "auto" }}>
            <table className="meet-table">
              <thead><tr><th>Who</th><th>Call with</th><th>Sent</th><th>Status</th>{SURVEY_QUESTIONS.map((q) => <th key={q.key} title={q.label}>{q.label.replace("The ", "").replace("Labb's staff and responsiveness", "Staff").replace("value of the meeting or call", "Value").replace("solution provided", "Solution").replace("technology available", "Technology").replace("Depth of knowledge", "Knowledge")}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/admin/leads/${r.lead_id}?tab=meetings`}>{r.recipient_name || r.sent_to}</Link>{r.company ? <span className="fine">, {r.company}</span> : null}
                      {r.comments && <p className="fine" style={{ textAlign: "left", margin: "4px 0 0", maxWidth: 420 }}>&ldquo;{r.comments}&rdquo;</p>}</td>
                    <td>{r.host_name || ""}</td>
                    <td className="fine">{fmtDate(r.sent_at)}</td>
                    <td className="fine">{r.submitted_at ? `Answered ${fmtDate(r.submitted_at)}` : r.opened_at ? "Opened" : new Date(r.expires_at).getTime() < Date.now() ? "Expired" : "Not opened"}</td>
                    {SURVEY_QUESTIONS.map((q) => <td key={q.key}>{r.submitted_at ? (r[q.key] ?? "N/A") : ""}</td>)}
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={9} className="fine">No surveys sent in this period.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
