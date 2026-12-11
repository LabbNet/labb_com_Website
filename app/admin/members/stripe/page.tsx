import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar } from "@/components/AdminBar";
import { requireAdmin } from "@/lib/admin";
import { stripeEnabled } from "@/lib/commerce";
import { stripeCardCheck } from "@/lib/cppBilling";

export const metadata: Metadata = { title: "CPP Stripe card check", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Read-only: looks up every active CPP member's main and alternate emails in Stripe and shows saved cards
// and any recurring Stripe charge already running. Changes nothing in Stripe or on labb.com.
export default async function StripeCheck() {
  await requireAdmin("/admin/members/stripe");
  if (!stripeEnabled) {
    return (<><AdminBar title="CPP Stripe card check" current="/admin/members" /><section className="section"><div className="wrap"><p>Stripe isn&apos;t configured on labb.com.</p></div></section></>);
  }
  const rows = await stripeCardCheck();
  const usable = (r: (typeof rows)[number]) => r.customers.some((c) => c.cards.some((k) => !k.expired));
  const ready = rows.filter(usable).length;
  const withSubs = rows.filter((r) => r.customers.some((c) => c.subs.length)).length;
  return (
    <>
      <AdminBar title="CPP Stripe card check" current="/admin/members" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap">
          <p style={{ marginTop: 0 }}><Link href="/admin/members">← All members</Link></p>
          <h1 style={{ margin: "0 0 6px" }}>Saved cards in Stripe</h1>
          <p className="form-sub">
            Read-only. Each active CPP member&apos;s main and alternate emails are looked up in Labb&apos;s Stripe account. Nothing is charged or changed.
          </p>
          <div className="stats" style={{ margin: "16px 0" }}>
            <div><strong>{rows.length}</strong><span>Active CPP members</span></div>
            <div><strong>{ready}</strong><span>Have an unexpired saved card</span></div>
            <div><strong>{rows.length - ready}</strong><span>No usable card in Stripe</span></div>
            <div><strong>{withSubs}</strong><span>Already have a recurring Stripe charge</span></div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="compare admin-table">
              <thead><tr><th>Member</th><th>Stripe customer</th><th>Saved cards</th><th>Recurring Stripe charges now</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row"><Link href={`/admin/members/${r.id}`}>{r.clinic || r.name}</Link><span className="sub">{r.name} · {r.emails.join(", ")}</span></th>
                    {r.customers.length === 0 ? (
                      <td colSpan={3}><span className="status s-flag">No Stripe customer for these emails</span></td>
                    ) : (
                      <>
                        <td>{r.customers.map((c) => <div key={c.id}><a href={`https://dashboard.stripe.com/customers/${c.id}`} target="_blank" rel="noopener">{c.id}</a><span className="sub">{c.email}</span></div>)}</td>
                        <td>{r.customers.flatMap((c) => c.cards).length
                          ? r.customers.flatMap((c) => c.cards.map((k) => (
                              <div key={k.id}>{k.brand} •••• {k.last4} · exp {k.exp}{k.isDefault ? " · default" : ""}{k.expired ? <span className="status s-flag"> expired</span> : null}</div>)))
                          : <span className="status s-flag">No saved card</span>}</td>
                        <td>{r.customers.flatMap((c) => c.subs).length
                          ? r.customers.flatMap((c) => c.subs.map((x) => (
                              <div key={x.id}><a href={`https://dashboard.stripe.com/subscriptions/${x.id}`} target="_blank" rel="noopener">{x.amount}/{x.interval}</a> · {x.status}{x.description ? ` · ${x.description}` : ""}</div>)))
                          : <span className="sub">None</span>}</td>
                      </>
                    )}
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
