import Link from "next/link";
import type { Metadata } from "next";
import { LeadBoard } from "@/components/LeadBoard";
import { currentAccount } from "@/lib/auth";
import { sql } from "@/lib/db";
import { isLpp, leadName, type LeadRow } from "@/lib/leads";
import { BOARD_LANES } from "@/lib/leadBoard";
import { segmentLabel, statusLabel } from "@/lib/segments";

export const metadata: Metadata = { title: "Lead swim lanes", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const shortDate = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const mtgWhen = (d: Date) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";

// A CPP member's own leads as swim lanes by status. Existing clients, archived and not-qualified leads stay off.
export default async function MemberSwimLanes({ searchParams }: { searchParams: Promise<{ q?: string; closed?: string }> }) {
  const m = (await currentAccount())!; // layout guarantees a signed-in member
  const sp = await searchParams;
  const q = (sp.q || "").toLowerCase().slice(0, 80);
  const like = `%${q}%`;
  const closedDays = sp.closed === "all" ? null : Number(sp.closed) > 0 ? Math.min(Number(sp.closed), 3650) : 60;
  const db = sql();
  const rows = await db<(LeadRow & { next_mtg: Date | null })[]>`
    select l.*, (select min(g.starts_at) from lead_meetings g where g.lead_id = l.id and g.status = 'booked' and g.ends_at > now()) as next_mtg
    from leads l
    where l.partner_id = ${m.id} and l.owner = 'partner' and not l.archived and not l.existing_client and l.status = any(${BOARD_LANES})
      ${q ? db`and (lower(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')) like ${like} or lower(l.email) like ${like} or lower(coalesce(l.company,'')) like ${like}
        or exists (select 1 from lead_contacts c where c.lead_id = l.id and (lower(c.email) like ${like} or lower(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) like ${like})))` : db``}
      ${closedDays === null ? db`` : db`and (l.status not in ('won', 'lost') or l.updated_at > now() - make_interval(days => ${closedDays}))`}
    order by l.updated_at desc
    limit 1000`;
  const now = Date.now();
  const cards = rows.map((l) => ({
    id: String(l.id), status: l.status, name: leadName(l), company: l.company, email: l.email, segment: segmentLabel(l.segment),
    received: shortDate(l.passed_at ?? l.created_at), updatedDays: Math.max(0, Math.floor((now - new Date(l.updated_at ?? l.created_at).getTime()) / 86_400_000)),
    lpp: isLpp(l), meeting: l.next_mtg ? mtgWhen(l.next_mtg) : null, source: null,
  }));
  const lanes = BOARD_LANES.map((v) => ({ value: v, label: statusLabel(v) }));

  return (
    <section className="section" style={{ paddingTop: 32 }}>
      <div className="wrap lb-wrap">
        <div className="leads-head">
          <div>
            <h1 style={{ fontSize: "1.8rem", margin: 0 }}>Swim lanes</h1>
            <p style={{ margin: "6px 0 0" }}>Your leads by stage. Drag a card to another lane, or use the menu on the card, to change its status. Every move is saved in the lead&apos;s history.</p>
          </div>
          <Link href="/members/leads" className="btn btn-outline">List view</Link>
        </div>
        <form method="get" className="admin-search" style={{ margin: "14px 0" }}>
          <input name="q" defaultValue={sp.q} placeholder="Search name, email or organization" aria-label="Search leads" />
          <select name="closed" defaultValue={sp.closed || "60"} aria-label="Won and lost leads to show">
            <option value="30">Won and lost: last 30 days</option>
            <option value="60">Won and lost: last 60 days</option>
            <option value="180">Won and lost: last 6 months</option>
            <option value="all">Won and lost: all</option>
          </select>
          <button className="btn btn-outline-dark" type="submit">Filter</button>
        </form>
        {!rows.length && !q && <p className="hero-card">No open leads yet. Labb will pass leads to you, and you can add your own on the <Link href="/members/leads#add">leads page</Link>.</p>}
        <LeadBoard lanes={lanes} cards={cards} endpoint="/api/members/leads/board" hrefBase="/members/leads#lead-" />
        <p className="fine" style={{ textAlign: "left", marginTop: 8 }}>Existing clients and leads marked not qualified aren&apos;t shown. Open the list view to add notes, send quotes and manage contacts.</p>
      </div>
    </section>
  );
}
