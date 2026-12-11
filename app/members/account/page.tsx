import { Alert } from "@/components/AuthCard";
import { currentMember } from "@/lib/auth";
import { Flash } from "@/components/AdminBar";
import { SignatureSettings } from "@/components/SignatureSettings";
import { readFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { listAltEmails } from "@/lib/memberEmails";

const errs: Record<string, string> = {
  current: "Your current password isn't right. Try again.",
  weak: "Use at least 10 characters, with at least one letter and one number.",
  match: "The two new passwords don't match.",
  "1": "Something went wrong. Try again.",
};

const perrs: Record<string, string> = {
  name: "Enter your name.",
  phone: "Enter a valid phone number.",
  state: "Use the two-letter state code, for example VA.",
  zip: "Enter a 5-digit ZIP code (or ZIP+4).",
  email: "Enter a valid email address.",
  username: "Usernames are 3 to 40 characters: lowercase letters, numbers, dots, dashes or underscores.",
  current: "To change your email or username, enter your current password correctly.",
  email_taken: "Another account already uses that email.",
  username_taken: "That username is taken. Pick another.",
  "1": "Something went wrong. Your details were not saved. Try again.",
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; changed?: string; saved?: string; perr?: string; alt?: string; altmsg?: string }> }) {
  const { error, changed, saved, perr, alt, altmsg } = await searchParams;
  const m = await currentMember();
  if (!m) return null; // layout redirects to sign in
  const [[sig], flash] = await Promise.all([
    sql()<{ signature_png: string | null; signature_name: string | null; signature_title: string | null; signature_at: Date | null }[]>`select signature_png, signature_name, signature_title, signature_at from members where id = ${m.id}`,
    readFlash(),
  ]);
  const altEmails = m.role === "member" ? await listAltEmails(m.id) : [];
  return (
    <section className="section" style={{ paddingTop: 40 }}>
      <div className="wrap split" style={{ alignItems: "start" }}>
        <div className="hero-card">
          <h1 className="form-title" style={{ fontSize: "2rem" }}>My account</h1>
          <p className="form-sub">Keep your contact details current so we can reach you about your CPP membership.</p>
          {saved && <Alert kind="ok">Your details have been saved.</Alert>}
          {perr && <Alert>{perrs[perr] || perrs["1"]}</Alert>}
          <form action="/api/auth/profile" method="post">
            <div className="fields" style={{ marginTop: 12 }}>
              <div className="field"><label htmlFor="p-name">Name<span className="req">*</span></label><input id="p-name" name="name" required maxLength={120} defaultValue={m.name} autoComplete="name" /></div>
              <div className="field"><label htmlFor="p-clinic">Clinic or company</label><input id="p-clinic" name="clinic" maxLength={160} defaultValue={m.clinic ?? ""} autoComplete="organization" /></div>
              <div className="field"><label htmlFor="p-phone">Phone</label><input id="p-phone" name="phone" type="tel" maxLength={25} defaultValue={m.phone ?? ""} autoComplete="tel" /></div>
              <div className="field"><label htmlFor="p-a1">Street address</label><input id="p-a1" name="address_line1" maxLength={160} defaultValue={m.address_line1 ?? ""} autoComplete="address-line1" /></div>
              <div className="field full"><label htmlFor="p-a2">Suite, unit (optional)</label><input id="p-a2" name="address_line2" maxLength={160} defaultValue={m.address_line2 ?? ""} autoComplete="address-line2" /></div>
              <div className="field"><label htmlFor="p-city">City</label><input id="p-city" name="city" maxLength={80} defaultValue={m.city ?? ""} autoComplete="address-level2" /></div>
              <div className="fields" style={{ gap: 12 }}>
                <div className="field"><label htmlFor="p-state">State</label><input id="p-state" name="state" maxLength={2} defaultValue={m.state ?? ""} autoComplete="address-level1" placeholder="VA" style={{ textTransform: "uppercase" }} /></div>
                <div className="field"><label htmlFor="p-zip">ZIP</label><input id="p-zip" name="postal_code" maxLength={10} defaultValue={m.postal_code ?? ""} autoComplete="postal-code" inputMode="numeric" /></div>
              </div>
            </div>
            <h2 style={{ fontSize: "1.1rem", margin: "26px 0 4px" }}>Sign-in details</h2>
            <p className="form-sub">Changing your email or username requires your current password. We notify your old email address when the email changes.</p>
            <div className="fields" style={{ marginTop: 12 }}>
              <div className="field"><label htmlFor="p-email">Email<span className="req">*</span></label><input id="p-email" name="email" type="email" required maxLength={200} defaultValue={m.email} autoComplete="email" /></div>
              <div className="field"><label htmlFor="p-user">Username<span className="req">*</span></label><input id="p-user" name="username" required minLength={3} maxLength={40} pattern="[a-zA-Z0-9._\-]{3,40}" defaultValue={m.username} autoComplete="username" /></div>
              <div className="field full"><label htmlFor="p-cur">Current password (only if changing email or username)</label><input id="p-cur" name="current" type="password" autoComplete="current-password" /></div>
            </div>
            <button className="btn btn-primary btn-block" style={{ marginTop: 18 }} type="submit">Save details</button>
          </form>
        </div>
        <div className="hero-card">
          <h2 className="form-title">Change password</h2>
          <p className="form-sub">Changing your password signs you out on other devices.</p>
          {changed && <Alert kind="ok">Your password has been changed.</Alert>}
          {error && <Alert>{errs[error] || errs["1"]}</Alert>}
          <form action="/api/auth/change-password" method="post">
            <div className="fields" style={{ gridTemplateColumns: "1fr", marginTop: 12 }}>
              <div className="field"><label htmlFor="c">Current password</label><input id="c" name="current" type="password" required autoComplete="current-password" /></div>
              <div className="field"><label htmlFor="n">New password</label><input id="n" name="password" type="password" required minLength={10} autoComplete="new-password" /></div>
              <div className="field"><label htmlFor="n2">Confirm new password</label><input id="n2" name="confirm" type="password" required minLength={10} autoComplete="new-password" /></div>
            </div>
            <button className="btn btn-primary btn-block" style={{ marginTop: 18 }} type="submit">Change password</button>
          </form>
        </div>
      </div>
      {m.role === "member" && (
        <div className="wrap" style={{ marginTop: 24 }}>
          <div className="hero-card">
            <h2 className="form-title">Alternate emails</h2>
            <p className="form-sub">Sign in with {m.email} or any email you add here, using your same password. Labb emails to you also go to these addresses.</p>
            {alt === "ok" && altmsg && <Alert kind="ok">{altmsg.slice(0, 200)}</Alert>}
            {alt === "err" && altmsg && <Alert>{altmsg.slice(0, 200)}</Alert>}
            <ul className="contract-list">
              {altEmails.map((a) => (
                <li key={a.id}>
                  <div><strong>{a.email}</strong></div>
                  <form action="/api/members/emails" method="post">
                    <input type="hidden" name="action" value="remove" />
                    <input type="hidden" name="alt" value={a.id} />
                    <button type="submit" className="linkish danger">Remove</button>
                  </form>
                </li>
              ))}
              {!altEmails.length && <li className="muted">No alternate emails yet.</li>}
            </ul>
            <form action="/api/members/emails" method="post" className="fields" style={{ gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end", marginTop: 12 }}>
              <input type="hidden" name="action" value="add" />
              <div className="field"><label htmlFor="alt-email">Add an email</label><input id="alt-email" name="email" type="email" required maxLength={160} autoComplete="email" /></div>
              <button type="submit" className="btn btn-outline-dark">Add email</button>
            </form>
          </div>
        </div>
      )}
      <div className="wrap" style={{ marginTop: 24 }}>
        <div className="hero-card">
          <h2 className="form-title">My signature</h2>
          <p className="form-sub">Saved once, used to countersign the agreement on your quotes automatically as soon as your client signs.</p>
          <Flash flash={flash} />
          <SignatureSettings back="/members/account" sig={{ ...sig, name: m.name, clinic: m.clinic }} />
        </div>
      </div>
    </section>
  );
}
