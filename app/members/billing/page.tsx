import { Flash } from "@/components/AdminBar";
import { readFlash } from "@/lib/admin";
import { currentAccount } from "@/lib/auth";
import { billingSummary, CLOSE_AFTER_DAYS } from "@/lib/cppBilling";
import { cppEmail } from "@/lib/site";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  trialing: "Card on file. Billing starts January 1, 2027.",
  active: "Paid and current.",
  past_due: "Past due: your last charge didn't go through. Update your card.",
  unpaid: "Past due: your last charge didn't go through. Update your card.",
  canceled: "Billing is not set up.",
};

export default async function Billing({ searchParams }: { searchParams: Promise<{ saved?: string; canceled?: string }> }) {
  const { saved, canceled } = await searchParams;
  const m = await currentAccount();
  if (!m) return null; // layout redirects to sign in
  if (m.role === "admin") {
    return (
      <section className="section" style={{ paddingTop: 40 }}>
        <div className="wrap">
          <h1 style={{ fontSize: "clamp(2rem, 4vw, 2.8rem)", marginTop: 12 }}>Billing</h1>
          <div className="form-ok" role="note" style={{ margin: "16px 0" }}>
            You&apos;re signed in as a Labb admin, so there&apos;s no CPP charge on this login. CPP members see their own charge and card here.
            To check a member&apos;s billing or email them a link to add their card, open the member under <a href="/admin/members">CPP</a> and use Stripe billing.
          </div>
          <p className="lede">What members see: one charge on the 1st of each month starting January 1, 2027, made up of the $60 CPP fee (which includes them as the first rep) plus $20 for each sales rep they add, with buttons to add a card or manage their card and invoices in Stripe.</p>
        </div>
      </section>
    );
  }
  const [b, flash] = await Promise.all([billingSummary(m.id), readFlash()]);
  if (!b) return null;
  const first = b.firstCharge.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

  return (
    <section className="section" style={{ paddingTop: 40 }}>
      <div className="wrap">
        <Flash flash={flash} />
        {saved && <div className="form-ok" role="status" style={{ marginBottom: 16 }}>Your card is saved. It can take a minute for this page to show it.</div>}
        {canceled && <div className="form-error" role="status" style={{ marginBottom: 16 }}>Card setup was canceled. Nothing was saved.</div>}
        <h1 style={{ fontSize: "clamp(2rem, 4vw, 2.8rem)", marginTop: 12 }}>Billing</h1>
        <p className="lede">
          Starting January 1, 2027, your CPP charges are billed through labb.com. You get one charge on the 1st of each month: the $60 CPP fee, which
          includes you as the first rep, plus $20 for each sales rep you add.
        </p>

        <div className="split" style={{ alignItems: "start", marginTop: 28 }}>
          <div className="hero-card">
            <h2 className="form-title" style={{ marginBottom: 4 }}>Your monthly CPP charge</h2>
            <ul className="contract-list">
              <li><div><strong>CPP fee</strong><span className="sub">Includes you as the first rep</span></div><span>$60</span></li>
              <li><div><strong>Added sales reps</strong><span className="sub">{b.reps} × $20</span></div><span>${b.reps * 20}</span></li>
              <li><div><strong>Total per month</strong></div><strong>${(b.monthlyCents / 100).toFixed(0)}</strong></li>
            </ul>
            <p className="fine-print" style={{ marginTop: 12 }}>Charged on the 1st of each month{b.started ? "" : `, starting ${first}`}.</p>
          </div>

          <div className="hero-card">
            <h2 className="form-title" style={{ marginBottom: 4 }}>Card</h2>
            {b.set ? (
              <>
                <p className="form-sub">{STATUS[b.cpp_billing_status ?? ""] ?? "Billing is set up."}</p>
                <form action="/api/members/billing" method="post">
                  <input type="hidden" name="action" value="portal" />
                  <button className="btn btn-primary" type="submit">Manage card and invoices</button>
                </form>
                <p className="fine-print" style={{ marginTop: 10 }}>Opens Stripe, where you can change the card used for your CPP fee and all rep fees, and download invoices.</p>
              </>
            ) : (
              <>
                <p className="form-sub">
                  {b.started
                    ? `No card on file. Add one now: CPP accounts are closed at ${CLOSE_AFTER_DAYS} days past due.`
                    : `Add your card now. Nothing is charged until ${first}.`}
                </p>
                <form action="/api/members/billing" method="post">
                  <input type="hidden" name="action" value="setup" />
                  <button className="btn btn-primary" type="submit">Add a card</button>
                </form>
                <p className="fine-print" style={{ marginTop: 10 }}>You&apos;ll enter your card securely with Stripe.</p>
              </>
            )}
          </div>
        </div>
        <p className="fine-print" style={{ marginTop: 20 }}>
          If a charge fails, we&apos;ll email you. CPP accounts are closed at {CLOSE_AFTER_DAYS} days past due. Questions? Write to {cppEmail}.
        </p>
      </div>
    </section>
  );
}
