import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { readFlash, requireAdmin } from "@/lib/admin";
import { BUDGET_CATEGORIES, budget, monthlyCpp } from "@/lib/cppBudget";
import { sql } from "@/lib/db";

export const metadata: Metadata = { title: "CPP budget", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const usd = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const usd2 = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const catLabel = (c: string) => BUDGET_CATEGORIES.find(([k]) => k === c)?.[1] ?? c;

// Superadmin only: what Labb spends on the CPP, line by line. Members see the totals only.
export default async function CppBudget() {
  const admin = await requireAdmin("/admin/cpp-budget");
  const [me] = await sql()<{ superadmin: boolean }[]>`select superadmin from members where id = ${admin.id}`;
  if (!me?.superadmin) redirect("/admin/members");
  const [b, flash] = await Promise.all([budget(), readFlash()]);

  const Row = ({ i }: { i: (typeof b.items)[number] }) => (
    <tr className={i.active ? "" : "bud-off"}>
      <td colSpan={8} style={{ padding: 0 }}>
        <form action="/api/admin/cpp-budget" method="post" className="bud-row">
          <input type="hidden" name="action" value="save" /><input type="hidden" name="id" value={i.id} />
          <input name="label" defaultValue={i.label} required maxLength={120} aria-label="Line item" />
          <select name="category" defaultValue={i.category} aria-label="Category">{BUDGET_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <span className="bud-amt">$<input name="amount" inputMode="decimal" defaultValue={(i.amount_cents / 100).toFixed(2)} aria-label="Amount" /></span>
          <select name="period" defaultValue={i.period} aria-label="Per"><option value="month">a month</option><option value="year">a year</option></select>
          <label className="bud-check" title="The amount is per active CPP member"><input type="checkbox" name="per_member" value="1" defaultChecked={i.per_member} /> per member</label>
          <span className="bud-pct"><input name="share" inputMode="decimal" defaultValue={i.share_pct} aria-label="CPP share" />%</span>
          <strong className="bud-cpp">{i.active ? usd2(monthlyCpp(i, b.members)) : "Off"}<span className="fine">/mo</span></strong>
          <span className="bud-acts">
            <button className="btn btn-outline-dark btn-sm" type="submit">Save</button>
            <button className="linkish" type="submit" name="toggle" value="1">{i.active ? "Turn off" : "Turn on"}</button>
            <button className="linkish" type="submit" name="remove" value="1">Delete</button>
          </span>
          <input name="note" defaultValue={i.note || ""} maxLength={200} placeholder="Note (only you see this)" className="bud-note" aria-label="Note" />
        </form>
      </td>
    </tr>
  );

  return (
    <>
      <AdminBar title="CPP budget" current="/admin/cpp-budget" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap">
          <Flash flash={flash} />
          <h1 style={{ fontSize: "1.8rem", margin: "0 0 6px" }}>CPP budget</h1>
          <p style={{ marginTop: 0, maxWidth: 820 }}>What Labb spends to run the Channel Partner Program, and what members pay. Only you see this page and the line items. CPP members see the totals only, once you publish them.</p>

          <div className="stats bud-stats">
            <div><strong>{usd(b.spend)}</strong><span>Labb spends on the CPP a month</span></div>
            <div><strong>{usd(b.income)}</strong><span>Members pay a month ({b.members} × {usd2(b.fee)})</span></div>
            <div><strong>{usd(b.net)}</strong><span>Labb covers a month</span></div>
            <div><strong>{usd(b.perMember)}</strong><span>Labb spends per member a month</span></div>
          </div>
          <p className="fine" style={{ textAlign: "left" }}>A year: Labb spends {usd(b.spend * 12)}, members pay {usd(b.income * 12)}, Labb covers {usd(b.net * 12)}. Members counted: active CPP members with active accounts.</p>

          <div className="hero-card bud-card">
            <h2>Line items</h2>
            <p className="fine" style={{ textAlign: "left", marginTop: 0 }}>Enter the full amount and the share that is CPP. A salary of $60,000 a year at 25% counts $1,250 a month. Check <em>per member</em> for costs paid for each active member, like Aligned.</p>
            <div className="bg-table-wrap">
              <table className="bg-table bud-table">
                <thead><tr><th colSpan={8}><span className="bud-head"><span>Line item</span><span>Category</span><span>Amount</span><span>Per</span><span></span><span>CPP share</span><span>CPP cost</span><span></span></span></th></tr></thead>
                <tbody>{b.items.map((i) => <Row key={i.id} i={i} />)}</tbody>
              </table>
            </div>
            <form action="/api/admin/cpp-budget" method="post" className="bud-row bud-new">
              <input type="hidden" name="action" value="add" />
              <input name="label" required maxLength={120} placeholder="New line item, e.g. Trade show booths" aria-label="New line item" />
              <select name="category" defaultValue="other" aria-label="Category">{BUDGET_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <span className="bud-amt">$<input name="amount" inputMode="decimal" placeholder="0.00" aria-label="Amount" /></span>
              <select name="period" defaultValue="month" aria-label="Per"><option value="month">a month</option><option value="year">a year</option></select>
              <label className="bud-check"><input type="checkbox" name="per_member" value="1" /> per member</label>
              <span className="bud-pct"><input name="share" inputMode="decimal" defaultValue="100" aria-label="CPP share" />%</span>
              <span></span>
              <span className="bud-acts"><button className="btn btn-primary btn-sm" type="submit">Add</button></span>
            </form>
            <p className="fine" style={{ textAlign: "left" }}>By category a month: {BUDGET_CATEGORIES.map(([k]) => [k, b.items.filter((i) => i.active && i.category === k).reduce((a, i) => a + monthlyCpp(i, b.members), 0)] as const).filter(([, v]) => v > 0).map(([k, v]) => `${catLabel(k)} ${usd(v)}`).join(" · ") || "nothing entered yet"}</p>
          </div>

          <div className="bud-grid">
            <div className="hero-card bud-card">
              <h2>Member fee</h2>
              <form action="/api/admin/cpp-budget" method="post" className="bud-inline">
                <input type="hidden" name="action" value="fee" />
                <span className="bud-amt">$<input name="fee" inputMode="decimal" defaultValue={(b.fee / 100).toFixed(2)} aria-label="Monthly fee per member" /></span> a month per member
                <button className="btn btn-outline-dark btn-sm" type="submit">Save</button>
              </form>
            </div>
            <div className="hero-card bud-card">
              <h2>What members see</h2>
              <div className="bud-preview">
                <p><strong>Labb&apos;s investment in the CPP</strong></p>
                <p>Labb spends <strong>{usd(b.spend)}</strong> a month to run the Channel Partner Program. Members pay <strong>{usd(b.income)}</strong> a month in total. Labb covers the other <strong>{usd(b.net)}</strong>.</p>
                <p>For every {usd2(b.fee)} you pay, Labb puts in {usd(b.perMember)}.</p>
              </div>
              <form action="/api/admin/cpp-budget" method="post" className="bud-inline">
                <input type="hidden" name="action" value="publish" /><input type="hidden" name="on" value={b.published ? "off" : "on"} />
                <span>{b.published ? <><strong>Published.</strong> Members see this on their portal home page.</> : <><strong>Not published.</strong> Members don&apos;t see anything yet.</>}</span>
                <button className={`btn btn-sm ${b.published ? "btn-outline-dark" : "btn-primary"}`} type="submit">{b.published ? "Unpublish" : "Publish to members"}</button>
              </form>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
