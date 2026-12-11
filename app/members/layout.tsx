import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { currentAccount } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { MemberNav } from "@/components/MemberNav";
import { billingSummary } from "@/lib/cppBilling";

export const metadata: Metadata = { title: "CPP Members", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function MembersLayout({ children }: { children: React.ReactNode }) {
  if (!dbConfigured) redirect("/login?error=unavailable");
  const m = await currentAccount();
  if (!m) redirect("/login?next=/members");
  if (m.role === "learner") redirect("/learn");
  if (m.role === "reader") redirect("/reads");
  const bill = m.role === "member" ? await billingSummary(m.id).catch(() => null) : null;
  const billNote = bill && !bill.set ? "no-card" : bill && (bill.cpp_billing_status === "past_due" || bill.cpp_billing_status === "unpaid") ? "past-due" : null;
  return (
    <>
      <section className="member-bar admin-bar">
        <div className="wrap">
          <div className="ab-top">
            <div>
              <span className="eyebrow">CPP member area</span>
              <strong>{m.clinic || m.name}</strong>
              {m.rep ? <span className="muted"> · {m.rep.name} (sales rep)</span> : m.clinic && <span className="muted"> · {m.name}</span>}
            </div>
            <div className="ab-util">
              <Link href="/members/account">My account</Link>
              {m.role === "admin" && <Link href="/admin/leads">Labb admin</Link>}
              <form action="/api/auth/logout" method="post"><button type="submit" className="linkish">Sign out</button></form>
            </div>
          </div>
          <MemberNav shelfLife={Boolean(m.shelf_life_tracker) || m.role === "admin"} />
        </div>
      </section>
      {billNote && (
        <div className="wrap" style={{ marginTop: 16 }}>
          <div className="form-error" role="note">
            {billNote === "past-due"
              ? "Your CPP account is past due. Update your card to keep your account open. "
              : bill?.started
                ? "No card on file for your CPP charges. Add a card to keep your account open. "
                : "Starting January 1, 2027, CPP fees are billed through labb.com. Add your card now; nothing is charged until January 1. "}
            <Link href="/members/billing">Go to Billing</Link>
          </div>
        </div>
      )}
      {children}
    </>
  );
}
