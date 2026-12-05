import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { listSessions } from "@/lib/oauth";
import { notifyAddresses } from "@/lib/leads";
import { onboardingEmails } from "@/lib/onboardingPdf";
import { mailProviders } from "@/lib/mail";
import { getQtPricing } from "@/lib/qtPricing";
import { FALLBACK_KIT_CENTS, lowestKitCents } from "@/lib/quickTest";
import { publishedKits } from "@/lib/kits";

export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminSettings() {
  const admin = await requireAdmin("/admin/settings");
  const [emails, flash, pr, onb, sessions] = await Promise.all([notifyAddresses(), readFlash(), getQtPricing(), onboardingEmails(), listSessions(admin.id)]);
  const missing = publishedKits.filter((k) => !pr.kitCents[k.slug]).map((k) => k.code);
  const d = (c: number) => (c / 100).toFixed(2);
  const providers = mailProviders();

  return (
    <>
      <AdminBar title="Settings" current="/admin/settings" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap" style={{ maxWidth: 760 }}>
          <Flash flash={flash} />
          <div className="hero-card lead-actions">
            <form action="/api/admin/settings" method="post">
              <input type="hidden" name="action" value="notify" />
              <h3><label htmlFor="s-notify">New lead notification address</label></h3>
              <p className="fine" style={{ margin: 0 }}>Every new website lead is emailed here. Separate more than one address with commas.</p>
              <input id="s-notify" name="emails" defaultValue={emails.join(", ")} required maxLength={600} />
              <button className="btn btn-primary" type="submit">Save</button>
            </form>
            <form action="/api/admin/settings" method="post">
              <input type="hidden" name="action" value="test" />
              <button className="btn btn-outline-dark" type="submit">Send a test notification</button>
            </form>
            <div>
              <h3>Order document recipients</h3>
              <p className="fine" style={{ margin: 0 }}>Everyone listed here gets the client onboarding and shipping PDF each time a client signs a quote.</p>
              <ul className="onb-list">
                {onb.map((e) => (
                  <li key={e}>
                    <span>{e}</span>
                    <form action="/api/admin/settings" method="post">
                      <input type="hidden" name="action" value="onboarding-remove" /><input type="hidden" name="email" value={e} />
                      <button className="btn btn-outline-dark btn-sm" type="submit" disabled={onb.length === 1} title={onb.length === 1 ? "Add another address before removing the last one" : undefined}>Remove</button>
                    </form>
                  </li>
                ))}
              </ul>
              <form action="/api/admin/settings" method="post" className="onb-add">
                <input type="hidden" name="action" value="onboarding-add" />
                <label htmlFor="s-onb" className="sr-only">Email to add</label>
                <input id="s-onb" name="email" type="email" required maxLength={160} placeholder="name@labb.com" />
                <button className="btn btn-primary" type="submit">Add email</button>
              </form>
            </div>
            <p className="fine" style={{ margin: 0 }}>
              Email sending: {providers.length ? providers.join(", then ") : "not configured. Leads are still saved, but no notification email goes out until SENDGRID_API_KEY (or Google Workspace SMTP) is set on Render."}
            </p>
          </div>

          <div className="hero-card lead-actions" style={{ marginTop: 24 }} id="pricing">
            <form action="/api/admin/settings" method="post">
              <input type="hidden" name="action" value="pricing" />
              <h3>Quick Test pricing</h3>
              <p className="fine" style={{ margin: 0 }}>Total = kit price + shipping (the customer picks overnight, second day or ground) + proctoring (at home) or collection fee (at a clinic). The kit price is the online sale price set for that kit in <a href="/admin/pricing#rapid-kits">CPP pricing</a>. Same price at home or at a clinic. Changes apply to new orders right away.</p>
              <div className="price-grid">
                <label>Overnight shipping ($)<input name="shipping" inputMode="decimal" defaultValue={d(pr.shippingCents)} required /></label>
                <label>Second day shipping ($)<input name="shipping2" inputMode="decimal" defaultValue={d(pr.shipping2DayCents)} required /></label>
                <label>Ground shipping ($)<input name="shippingGround" inputMode="decimal" defaultValue={d(pr.shippingGroundCents)} required /></label>
                <label>Proctoring or collection, non-observed ($)<input name="proctorNon" inputMode="decimal" defaultValue={d(pr.proctorNonObservedCents)} required /></label>
                <label>Proctoring or collection, observed ($)<input name="proctorObs" inputMode="decimal" defaultValue={d(pr.proctorObservedCents)} required /></label>
              </div>
              <p className="fine" style={{ margin: 0 }}>
                Example: lowest priced kit, non-observed, ground = ${d(lowestKitCents(pr))} + ${d(pr.shippingGroundCents)} + ${d(pr.proctorNonObservedCents)} = ${d(lowestKitCents(pr) + pr.shippingGroundCents + pr.proctorNonObservedCents)}.
                {missing.length > 0 && <> No online sale price yet for {missing.join(", ")}; those kits use ${d(FALLBACK_KIT_CENTS)} until one is set.</>}
              </p>
              <button className="btn btn-primary" type="submit">Save pricing</button>
            </form>
          </div>

          <div className="hero-card lead-actions" style={{ marginTop: 24 }} id="claude">
            <h3>Connected Claude sessions</h3>
            <p className="fine" style={{ margin: 0 }}>Claude apps you allowed to use the admin as you. Revoke one you don&apos;t recognize or no longer use, for example on a lost laptop.</p>
            {sessions.length === 0 ? (
              <p className="fine" style={{ margin: 0 }}>None connected.</p>
            ) : (
              sessions.map((s) => (
                <form key={s.family} action="/api/admin/claude" method="post">
                  <input type="hidden" name="family" value={s.family} />
                  <p style={{ margin: 0 }}>
                    <strong>{s.clientName.length > 60 ? `${s.clientName.slice(0, 60)}…` : s.clientName}</strong>
                    <span className="fine"> · connected {fmtDate(s.createdAt)} · {s.lastUsedAt ? `last used ${fmtDate(s.lastUsedAt)}` : "not used yet"}</span>
                  </p>
                  <button className="btn btn-outline-dark" type="submit">Revoke</button>
                </form>
              ))
            )}
          </div>
        </div>
      </section>
    </>
  );
}
