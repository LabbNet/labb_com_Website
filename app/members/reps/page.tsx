import Link from "next/link";
import { Flash } from "@/components/AdminBar";
import { fmtDate, readFlash } from "@/lib/admin";
import { currentAccount } from "@/lib/auth";
import { billingSummary } from "@/lib/cppBilling";
import { listReps, REP_MONTHLY_LABEL } from "@/lib/cppReps";
import { cppEmail } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function SalesReps() {
  const m = await currentAccount();
  if (!m) return null; // layout redirects to sign in
  const [reps, flash, bill] = await Promise.all([listReps(m.id), readFlash(), billingSummary(m.id)]);
  const monthly = bill ? bill.monthlyCents / 100 : 60;

  return (
    <section className="section" style={{ paddingTop: 40 }}>
      <div className="wrap">
        <Flash flash={flash} />
        <h1 style={{ fontSize: "clamp(2rem, 4vw, 2.8rem)", marginTop: 12 }}>Sales reps</h1>
        <p className="lede">
          Add sales reps to your CPP account. Each rep gets their own login and sees the same member area you do: resources, pricing, leads, quotes
          and certifications.
        </p>
        <div className="hero-card" role="note" style={{ marginTop: 16, borderLeft: "4px solid var(--orange)" }}>
          <strong>Each added sales rep costs {REP_MONTHLY_LABEL}.</strong> You are the first rep on your account, included in your $60 monthly CPP fee.
          Each rep you add is $20 more on your monthly CPP charge, billed on the 1st until you remove the rep. Removing a rep takes the $20 off and
          deletes their login.
        </div>

        <div className="split" style={{ alignItems: "start", gridTemplateColumns: "1fr 1.2fr", marginTop: 28 }}>
          {bill?.set ? (
            <form className="hero-card" action="/api/members/reps" method="post">
              <input type="hidden" name="action" value="add" />
              <h2 className="form-title">Add a sales rep</h2>
              <div className="fields">
                <div className="field full"><label htmlFor="r-name">Rep&apos;s full name<span className="req">*</span></label><input id="r-name" name="name" required maxLength={120} /></div>
                <div className="field full"><label htmlFor="r-email">Rep&apos;s email<span className="req">*</span></label><input id="r-email" name="email" type="email" required maxLength={160} /></div>
                <label className="check full">
                  <input type="checkbox" name="ack_cost" value="yes" required /> I understand this sales rep adds {REP_MONTHLY_LABEL} to my monthly CPP charge until I remove the rep.
                </label>
              </div>
              <button className="btn btn-primary" type="submit" style={{ marginTop: 16 }}>Add rep ({REP_MONTHLY_LABEL})</button>
            </form>
          ) : (
            <div className="hero-card">
              <h2 className="form-title">Add a sales rep</h2>
              <p className="form-sub">Reps are billed on your monthly CPP charge, so add a card under Billing first.</p>
              <Link className="btn btn-primary" href="/members/billing">Go to Billing</Link>
            </div>
          )}

          <div className="hero-card">
            <h2 className="form-title" style={{ marginBottom: 4 }}>Your reps</h2>
            <p className="form-sub">
              {reps.length ? `${reps.length} added rep${reps.length === 1 ? "" : "s"}` : "No added reps yet."} · Monthly CPP charge: ${monthly.toFixed(0)}
            </p>
            <ul className="contract-list">
              {reps.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{r.name}</strong> · {r.email}
                    <span className="sub">
                      Added {fmtDate(r.created_at)} · {r.status === "invited" ? "Login not set up yet" : r.status === "disabled" ? "Login off" : r.last_login_at ? `Last signed in ${fmtDate(r.last_login_at)}` : "Active"}
                      {r.status !== "disabled" ? ` · ${REP_MONTHLY_LABEL}` : ""}
                    </span>
                  </div>
                  <form action="/api/members/reps" method="post">
                    <input type="hidden" name="action" value="remove" />
                    <input type="hidden" name="rep" value={r.id} />
                    <button type="submit" className="linkish danger">Remove</button>
                  </form>
                </li>
              ))}
            </ul>
            <p className="fine-print" style={{ marginTop: 12 }}>Questions about billing? Write to {cppEmail}.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
