import type { Metadata } from "next";
import Link from "next/link";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { listPending } from "@/lib/pending";

export const metadata: Metadata = { title: "Approvals", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const minutesLeft = (d: Date) => Math.max(0, Math.ceil((new Date(d).getTime() - Date.now()) / 60_000));

// Requests Claude made on this admin's behalf that are still waiting (pending and not expired).
export default async function AdminApprovals() {
  const admin = await requireAdmin("/admin/approvals");
  const [rows, flash] = await Promise.all([listPending(admin.id), readFlash()]);

  return (
    <>
      <AdminBar title="Approvals" current="/admin/approvals" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap" style={{ maxWidth: 900 }}>
          <Flash flash={flash} />
          <p className="fine">Changes Claude asked to make for you. Each one waits here for 30 minutes, then expires.</p>
          {rows.length === 0 ? (
            <p>Nothing is waiting for your approval.</p>
          ) : (
            <table className="compare admin-table">
              <thead>
                <tr><th>Request</th><th>Asked</th><th>Time left</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/admin/approvals/${r.id}`}>{r.summary}</Link></td>
                    <td>{fmtDate(r.created_at)}</td>
                    <td>{minutesLeft(r.expires_at)} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}
