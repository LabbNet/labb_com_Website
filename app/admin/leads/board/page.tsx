import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar } from "@/components/AdminBar";
import { LeadBoard } from "@/components/LeadBoard";
import { requireAdmin } from "@/lib/admin";
import { sql } from "@/lib/db";
import { isLpp, leadName, type LeadRow } from "@/lib/leads";
import { BOARD_LANES } from "@/lib/leadBoard";
import { SEGMENTS, isSegment, segmentLabel, statusLabel } from "@/lib/segments";

export const metadata: Metadata = { title: "Lead swim lanes", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const shortDate = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const mtgWhen = (d: Date) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";

// Labb leads as swim lanes by status. CPP members' leads, existing clients, archived and not-qualified leads stay off.
export default async function LeadSwimLanes({ searchParams }: { searchParams: Promise<{ q?: string; segment?: string; closed?: string }> }) {
  await requireAdmin("/admin/leads/board");
  const sp = await searchParams;
  const q = (sp.q || "").toLowerCase().slice(0, 80);
  const like = `%${q}%`;
  const segment = isSegment(sp.segment) ? sp.segment : "";
  const closedDays = sp.closed === "all" ? null : Number(sp.closed) > 0 ? Math.min(Number(sp.closed), 3650) : 60;
  const db = sql();
  const rows = await db<(LeadRow & { next_mtg: Date | null })[]>`
    select l.*, (select min(g.starts_at) from lead_meetings g where g.lead_id = l.id and g.status = 'booked' and g.ends_at > now()) as next_mtg
    from leads l
    where l.owner = 'labb' and not l.archived and not l.existing_client and l.status = any(${BOARD_LANES})
      and l.type not in ('newsletter')
      ${segment ? db`and l.segment = ${segment}` : db``}
      ${q ? db`and (lower(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')) like ${like} or lower(l.email) like ${like} or lower(coalesce(l.company,'')) like ${like})` : db``}
      ${closedDays === null ? db`` : db`and (l.status not in ('won', 'lost') or l.updated_at > now() - make_interval(days => ${closedDays}))`}
    order by l.updated_at desc
    limit 1500`;
  const now = Date.now();
  const cards = rows.map((l) => ({
    id: String(l.id), status: l.status, name: leadName(l), company: l.company, email: l.email, segment: segmentLabel(l.segment),
    received: shortDate(l.created_at), updatedDays: Math.max(0, Math.floor((now - new Date(l.updated_at ?? l.created_at).getTime()) / 86_400_000)),
    lpp: isLpp(l), meeting: l.next_mtg ? mtgWhen(l.next_mtg) : null, source: l.type === "meeting-request" ? "booked a call" : null,
  }));
  const lanes = BOARD_LANES.map((v) => ({ value: v, label: statusLabel(v) }));

  return (
    <>
      <AdminBar title="Lead swim lanes" current="/admin/leads" />
      <section className="section" style={{ paddingTop: 28 }}>
        <div className="wrap lb-wrap">
          <div className="leads-top">
            <Link href="/admin/leads" className="fine">← Leads list</Link>
            <Link href="/admin/leads/new" className="btn btn-outline btn-sm">+ Add a lead</Link>
          </div>
          <form method="get" className="admin-search" style={{ marginBottom: 14 }}>
            <input name="q" defaultValue={sp.q} placeholder="Search name, email or organization" aria-label="Search leads" />
            <select name="segment" defaultValue={segment} aria-label="Segment">
              <option value="">All segments</option>
              {SEGMENTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <select name="closed" defaultValue={sp.closed || "60"} aria-label="Won and lost leads to show">
              <option value="30">Won and lost: last 30 days</option>
              <option value="60">Won and lost: last 60 days</option>
              <option value="180">Won and lost: last 6 months</option>
              <option value="all">Won and lost: all</option>
            </select>
            <button className="btn btn-outline-dark" type="submit">Filter</button>
          </form>
          <p className="fine" style={{ textAlign: "left", margin: "0 0 12px" }}>Labb leads by status. Drag a card to another lane, or use the menu on the card, to change its status. Every move is saved in the lead&apos;s history. CPP members&apos; leads, existing clients and leads marked not qualified aren&apos;t shown.</p>
          <LeadBoard lanes={lanes} cards={cards} />
        </div>
      </section>
    </>
  );
}
