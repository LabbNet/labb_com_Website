import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import "@/lib/admin/executors";
import { getPending } from "@/lib/pending";

export const metadata: Metadata = { title: "Approve a Claude request", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const LABEL: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "Approved and done",
  cancelled: "Cancelled",
  failed: "Failed",
  expired: "Expired (not run)",
};

export default async function AdminApproval({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/approvals/${encodeURIComponent(id)}`);
  const [row, flash] = await Promise.all([getPending(id), readFlash()]);
  if (!row) notFound();

  const mine = row.actor_id === admin.id;
  const open = row.status === "pending";
  // An approved row with no result means the claim was saved but the outcome wasn't (see decidePending).
  const label = row.status === "approved" && row.result === null
    ? "Approved, outcome not recorded. Check the record before trying again"
    : (LABEL[row.status] ?? row.status);
  const left = Math.max(0, Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / 60_000));

  return (
    <>
      <AdminBar title="Approvals" current="/admin/approvals" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap" style={{ maxWidth: 760 }}>
          <p><Link href="/admin/approvals">← All approvals</Link></p>
          <Flash flash={flash} />
          <div className="hero-card lead-actions">
            <h3>{row.summary}</h3>
            <p className="fine" style={{ margin: 0 }}>
              Requested through Claude by {row.actor_name} on {fmtDate(row.created_at)}.{" "}
              {open ? <>Expires in {left} min.</> : <>Status: {label}.</>}
            </p>
            {row.result && <p style={{ margin: 0 }}>{row.result}</p>}
            <p className="fine" style={{ margin: 0 }}>Tool: <code>{row.tool}</code></p>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0 }}>{JSON.stringify(row.input, null, 2)}</pre>
            {open && !mine && <p className="form-error" style={{ margin: 0 }}>Only {row.actor_name} can approve this.</p>}
            {open && mine && (
              <form action="/api/admin/approvals" method="post" style={{ display: "flex", gap: 12 }}>
                <input type="hidden" name="id" value={row.id} />
                <button className="btn btn-primary" type="submit" name="decision" value="approve">Approve</button>
                <button className="btn btn-outline-dark" type="submit" name="decision" value="cancel">Cancel</button>
              </form>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
