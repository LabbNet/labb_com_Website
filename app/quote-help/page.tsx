import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Find your Labb quote", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Where a signed-out visitor lands from a staff quote link. Customers get their own quote link by email
// (the pay page while a signed quote is unpaid); Labb staff and CPP members can sign in from here.
export default async function QuoteHelp({ searchParams }: { searchParams: Promise<{ sent?: string; staff?: string; e?: string }> }) {
  const { sent, staff, e } = await searchParams;
  const next = staff && /^\/(admin|members)\/sales-quotes(\/\d+)?$/.test(staff) ? staff : "/members";
  return (
    <section className="section" style={{ paddingTop: 48 }}>
      <div className="wrap" style={{ maxWidth: 620 }}>
        <span className="eyebrow">Labb</span>
        <h1 style={{ fontSize: "2rem", margin: "6px 0 10px" }}>Find your quote</h1>
        {sent ? (
          <div className="hero-card">
            <p style={{ margin: 0 }}><strong>Check your email.</strong> If there&apos;s a Labb quote for that address, we just sent you a link to it. A signed quote that still needs payment opens straight to the payment page.</p>
          </div>
        ) : (
          <form action="/api/quote/find" method="post" className="hero-card">
            <p style={{ marginTop: 0 }}>Enter the email address your quote was sent to. We&apos;ll email you a link that opens your quote, or the payment page if you&apos;ve signed and still need to pay.</p>
            {e && <p className="form-error" role="alert">Enter a valid email address.</p>}
            <div className="field"><label htmlFor="qh-e">Email</label><input id="qh-e" name="email" type="email" required maxLength={200} autoComplete="email" /></div>
            <button className="btn btn-primary" type="submit" style={{ marginTop: 14 }}>Email me my quote link</button>
          </form>
        )}
        <p className="fine" style={{ textAlign: "left", marginTop: 18 }}>Labb team member or CPP member? <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link> to manage quotes.</p>
      </div>
    </section>
  );
}
