import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { TerminateCpp } from "@/components/TerminateCpp";
import { terminationEmail } from "@/lib/contracts";
import { DeleteCppAccount } from "@/components/DeleteCppAccount";
import { MergeCppAccount } from "@/components/MergeCppAccount";
import { listReps } from "@/lib/cppReps";
import { billingSummary } from "@/lib/cppBilling";
import { listAltEmails } from "@/lib/memberEmails";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { sql } from "@/lib/db";
import { activeTemplate } from "@/lib/contracts";

export const metadata: Metadata = { title: "CPP Member", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = {
  created: "Account created",
  invite_sent: "Invite sent",
  login: "Signed in",
  disabled: "Account disabled",
  enabled: "Account re-enabled",
  made_admin: "Made admin",
  admin_removed: "Admin removed",
  reset_link_created: "Reset link created",
  cpp_start_date: "CPP start date set",
  cpp_active: "CPP set to active",
  cpp_inactive: "CPP set to inactive",
  cpp_terminated: "CPP contract terminated",
  cpp_prospect: "CPP set to prospect",
  prospect_created: "Became a CPP prospect",
  contract_sent: "Contract sent",
  contract_signed: "Contract signed by partner",
  contract_countersigned: "Contract countersigned by Labb",
  contract_uploaded: "Contract uploaded",
  contract_deleted: "Contract deleted",
  contract_pandadoc: "PandaDoc contract linked",
  contract_jotform: "Jotform reseller agreement linked",
  details_updated: "Details updated",
  cpp_fee_status: "CPP fee status changed",
  shelf_life_on: "Shelf-Life Tracker turned on",
  shelf_life_off: "Shelf-Life Tracker turned off",
  rep_added: "Sales rep added",
  rep_removed: "Sales rep removed",
  rep_disabled: "Sales rep login turned off",
  merged: "Account merged in",
  alt_email_added: "Alternate email added",
  billing_set_up: "Card saved for CPP billing",
  billing_status: "Stripe billing status",
  billing_notice: "Past-due notice sent",
  billing_closed: "CPP account closed for non-payment",
  fee_linked: "Linked to the CPP fee list",
  billing_reminder: "Billing email sent",
  alt_email_removed: "Alternate email removed",
};

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDay = (d: string | null) =>
  d ? new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "Not set";

type Row = {
  id: string; name: string; email: string; username: string; clinic: string | null; phone: string | null;
  city: string | null; state: string | null; role: string; status: string; created_at: Date; last_login_at: Date | null;
  cpp_start_date: string | null; cpp_status: "prospect" | "active" | "inactive" | "terminated"; cpp_status_changed_at: Date | null; legal_name: string | null;
  shelf_life_tracker: boolean; cpp_fee_status: string | null; cpp_fee_note: string | null; cpp_fee_as_of: string | null; parent_member_id: string | null;
};

export default async function AdminMember({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/members/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = sql();
  const [m] = await db<Row[]>`
    select id, name, email, username, clinic, phone, city, state, role, status, created_at, last_login_at,
      to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_status, cpp_status_changed_at, legal_name, shelf_life_tracker,
      cpp_fee_status, cpp_fee_note, to_char(cpp_fee_as_of, 'Mon FMDD, YYYY') as cpp_fee_as_of, parent_member_id
    from members where id = ${id}`;
  if (!m || m.role === "reader" || m.role === "admin") notFound(); // admin users are managed in Settings -> Admin users
  if (m.role === "rep" && m.parent_member_id) redirect(`/admin/members/${m.parent_member_id}`); // reps are managed on their CPP account
  // Only CPP member accounts (added by a Labb admin) are CPP. Course learners are managed under Learning.
  if (m.role === "learner") redirect(`/admin/learners?q=${encodeURIComponent(m.email)}`);
  if (m.role !== "member") notFound();
  const [reps, others, altEmails, bill] = await Promise.all([
    listReps(m.id),
    db<{ id: string; name: string; email: string; clinic: string | null }[]>`
      select id, name, email, clinic from members where role = 'member' and id <> ${m.id} order by lower(coalesce(clinic, name))`,
    listAltEmails(m.id),
    m.role === "member" ? billingSummary(m.id) : Promise.resolve(null),
  ]);
  const [contracts, events, flash, template, requests] = await Promise.all([
    db<{ id: string; filename: string; size_bytes: number; note: string | null; uploaded_at: Date; by_name: string | null; external_url: string | null }[]>`
      select c.id, c.filename, c.size_bytes, c.note, c.uploaded_at, u.name as by_name, c.external_url
      from member_contracts c left join members u on u.id = c.uploaded_by
      where c.member_id = ${id} order by c.uploaded_at desc`,
    db<{ id: string; event: string; detail: string | null; actor: string | null; created_at: Date }[]>`
      select e.id, e.event, e.detail, a.name as actor, e.created_at
      from member_events e left join members a on a.id = e.actor_id
      where e.member_id = ${id} and e.event <> 'login' order by e.created_at desc limit 40`,
    readFlash(),
    activeTemplate(),
    db<{ id: string; status: string; sent_to: string; sent_at: Date; expires_at: Date; viewed_at: Date | null; signed_at: Date | null;
      signer_name: string | null; version: string; member_contract_id: string | null; by_name: string | null;
      labb_signed_at: Date | null; labb_signer_name: string | null }[]>`
      select r.id, r.status, r.sent_to, r.sent_at, r.expires_at, r.viewed_at, r.signed_at, r.signer_name, t.version, r.member_contract_id, u.name as by_name,
        r.labb_signed_at, r.labb_signer_name
      from contract_requests r join contract_templates t on t.id = r.template_id left join members u on u.id = r.sent_by
      where r.member_id = ${id} order by r.sent_at desc limit 10`,
  ]);
  const signed = requests.find((r) => r.status === "signed");
  const pending = requests.find((r) => (r.status === "sent" || r.status === "viewed") && r.expires_at.getTime() > Date.now());
  const cppLabel = { prospect: "CPP prospect", active: "CPP active", inactive: "CPP inactive", terminated: "CPP terminated" }[m.cpp_status];
  const cppClass = { prospect: "s-invited", active: "s-active", inactive: "s-disabled", terminated: "s-flag" }[m.cpp_status];

  return (
    <>
      <AdminBar title="CPP member" current="/admin/members" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap">
          <p style={{ marginTop: 0 }}><Link href="/admin/members">← All members</Link></p>
          <Flash flash={flash} />
          <div className="member-head">
            <div>
              <h1 style={{ margin: "0 0 6px" }}>{m.clinic || m.name}</h1>
              <p className="muted" style={{ margin: 0 }}>
                {m.clinic ? `${m.name} · ` : ""}{m.email} · {m.username} · <Link href={`/admin/crm/p/${encodeURIComponent(m.email.toLowerCase())}`}>CRM record</Link>
                {m.phone ? ` · ${m.phone}` : ""}{m.city ? ` · ${m.city}${m.state ? `, ${m.state}` : ""}` : ""}
              </p>
            </div>
            <span className={`status ${cppClass}`}>{cppLabel}</span>
          </div>

          <details className="hero-card" style={{ marginTop: 28 }}>
            <summary className="btn btn-outline-dark">Edit member details</summary>
            <form action="/api/admin/members/cpp" method="post" autoComplete="off" style={{ marginTop: 16 }}>
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="action" value="details" />
              <div className="fields" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                <div className="field"><label htmlFor="d-name">Full name</label><input id="d-name" name="name" defaultValue={m.name} maxLength={120} required /></div>
                <div className="field"><label htmlFor="d-email">Email</label><input id="d-email" name="email" type="email" defaultValue={m.email} maxLength={160} required /></div>
                <div className="field"><label htmlFor="d-user">Username</label><input id="d-user" name="username" defaultValue={m.username} pattern="[a-zA-Z0-9._-]{3,40}" required /></div>
                <div className="field"><label htmlFor="d-clinic">Clinic or business</label><input id="d-clinic" name="clinic" defaultValue={m.clinic ?? ""} maxLength={160} /></div>
                <div className="field"><label htmlFor="d-legal">Legal name (on the agreement)</label><input id="d-legal" name="legal_name" defaultValue={m.legal_name ?? ""} maxLength={200} /></div>
                <div className="field"><label htmlFor="d-phone">Phone</label><input id="d-phone" name="phone" defaultValue={m.phone ?? ""} maxLength={40} /></div>
                <div className="field"><label htmlFor="d-city">City</label><input id="d-city" name="city" defaultValue={m.city ?? ""} maxLength={80} /></div>
                <div className="field"><label htmlFor="d-state">State</label><input id="d-state" name="state" defaultValue={m.state ?? ""} maxLength={40} /></div>
              </div>
              <p className="form-sub" style={{ margin: "12px 0 0" }}>Changing the email changes where the member signs in and gets CPP emails.</p>
              <button className="btn btn-primary" style={{ marginTop: 14 }} type="submit">Save details</button>
            </form>
          </details>

          <div className="hero-card agreement-card" style={{ marginTop: 28 }}>
            <div className="agreement-head">
              <div>
                <h2 className="form-title" style={{ marginBottom: 4 }}>CPP agreement</h2>
                <p className="form-sub" style={{ margin: 0 }}>
                  {signed
                    ? <>Signed {fmtDate(signed.signed_at!)} by <strong>{signed.signer_name}</strong> (version {signed.version}).{" "}
                        {signed.labb_signed_at
                          ? <>Countersigned by {signed.labb_signer_name} {fmtDate(signed.labb_signed_at)}. <strong>Fully executed.</strong>{" "}</>
                          : <strong>Waiting for Labb&apos;s countersignature.</strong>}{" "}
                        {signed.member_contract_id && <a href={`/api/admin/members/contracts/${signed.member_contract_id}`} target="_blank" rel="noopener">Open the PDF</a>}</>
                    : pending
                      ? <>Sent to {pending.sent_to} {fmtDate(pending.sent_at)}{pending.viewed_at ? `, opened ${fmtDate(pending.viewed_at)}` : ", not opened yet"}. The link expires {fmtDate(pending.expires_at)}.</>
                      : template
                        ? <>Sends {template.title}, version {template.version}, to {m.email} for electronic signature.</>
                        : <>Upload the agreement PDF before sending. <Link href="/admin/members/agreement">Upload the CPP agreement</Link></>}
                </p>
              </div>
              <form action="/api/admin/members/cpp" method="post">
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="send-contract" />
                <button className="btn btn-primary" type="submit" disabled={!template}>{pending || signed ? "Send Contract again" : "Send Contract"}</button>
              </form>
            </div>
            {signed && !signed.labb_signed_at && (
              <form action="/api/admin/members/cpp" method="post" className="countersign">
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="countersign" />
                <input type="hidden" name="rid" value={signed.id} />
                <div className="field">
                  <label htmlFor="cs-title">Your title on Labb&apos;s signature line</label>
                  <input id="cs-title" name="title" defaultValue="Chief Executive Officer" maxLength={120} required />
                </div>
                <button className="btn btn-primary" type="submit">Countersign for Labb</button>
                <p className="form-sub" style={{ margin: 0 }}>Signs as you ({admin.name}) with today&apos;s date, which becomes the Effective Date, and emails the fully executed copy to the partner.</p>
              </form>
            )}
            {requests.length > 0 && (
              <ul className="contract-list" style={{ marginTop: 14 }}>
                {requests.map((r) => (
                  <li key={r.id}>
                    <div>
                      <strong>{r.status === "signed" ? (r.labb_signed_at ? "Fully executed" : "Signed by partner") : r.status === "void" ? "Replaced by a newer link" : r.expires_at.getTime() < Date.now() ? "Expired" : r.status === "viewed" ? "Opened, not signed" : "Sent, not opened"}</strong>
                      {" "}· version {r.version}
                      <span className="sub">Sent {fmtDate(r.sent_at)} to {r.sent_to}{r.by_name ? ` by ${r.by_name}` : ""}{r.signed_at ? ` · signed ${fmtDate(r.signed_at)}` : ""}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="form-sub" style={{ margin: "12px 0 0" }}><Link href="/admin/members/agreement">Manage the agreement PDF</Link></p>
          </div>

          <div className="split" style={{ alignItems: "start", gridTemplateColumns: "1fr 1fr", marginTop: 28 }}>
            <div className="hero-card">
              <h2 className="form-title">CPP record</h2>
              <p className="form-sub">
                Start date: <strong>{fmtDay(m.cpp_start_date)}</strong>
                {m.cpp_status_changed_at ? ` · Status changed ${fmtDate(m.cpp_status_changed_at)}` : ""}
              </p>
              <form action="/api/admin/members/cpp" method="post">
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="program" />
                <div className="fields" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  <div className="field" style={{ gridColumn: "1 / -1" }}>
                    <label htmlFor="cpp-fee">$60/mo CPP fee</label>
                    <select id="cpp-fee" name="cpp_fee_status" defaultValue={m.cpp_fee_status ?? ""}>
                      <option value="">Unknown</option>
                      <option value="current">Paying (current)</option>
                      <option value="past_due">Past due</option>
                      <option value="not_billed">Not billed</option>
                    </select>
                    {(m.cpp_fee_note || m.cpp_fee_as_of) && <span className="sub" style={{ display: "block", marginTop: 6 }}>{m.cpp_fee_note ? `${m.cpp_fee_note}. ` : ""}{m.cpp_fee_as_of ? `As of ${m.cpp_fee_as_of}.` : ""}</span>}
                  </div>
                  <div className="field">
                    <label htmlFor="cpp-start">CPP start date</label>
                    <input id="cpp-start" name="start" type="date" defaultValue={m.cpp_start_date ?? ""} />
                  </div>
                  <div className="field">
                    <label htmlFor="cpp-status">CPP status</label>
                    <select id="cpp-status" name="cpp_status" defaultValue={m.cpp_status}>
                      <option value="prospect">Prospect</option>
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                      <option value="terminated">Terminated</option>
                    </select>
                  </div>
                </div>
                <button className="btn btn-primary" style={{ marginTop: 16 }} type="submit">Save</button>
              </form>
              <p className="form-sub" style={{ marginTop: 16, marginBottom: 0 }}>
                CPP status tracks the partnership. Login access is separate: account status is <strong>{m.status}</strong>
                {m.status !== "disabled" ? ". Disable the account on the members list if they should no longer sign in." : "."}
              </p>
            </div>

            <div className="hero-card">
              <h2 className="form-title">Contracts</h2>
              <p className="form-sub">Signed CPP agreements and amendments. PDF, Word, PNG or JPG, up to 15 MB. Only Labb admins can open them.</p>
              <form action="/api/admin/members/cpp" method="post" encType="multipart/form-data">
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="upload" />
                <div className="fields" style={{ gridTemplateColumns: "1fr" }}>
                  <div className="field">
                    <label htmlFor="c-file">Contract file</label>
                    <input id="c-file" name="contract" type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" required />
                  </div>
                  <div className="field">
                    <label htmlFor="c-note">Note (optional)</label>
                    <input id="c-note" name="note" placeholder="For example: Signed agreement, 2026 renewal" maxLength={300} />
                  </div>
                </div>
                <button className="btn btn-outline-dark" style={{ marginTop: 16 }} type="submit">Upload contract</button>
              </form>
              <ul className="contract-list">
                {contracts.map((c) => (
                  <li key={c.id}>
                    <div>
                      <a href={c.external_url || `/api/admin/members/contracts/${c.id}`} target="_blank" rel="noopener">{c.filename}</a>
                      <span className="sub">
                        {c.external_url
                          ? <>{kb(c.size_bytes)} · {c.note || "Signed copy in Google Drive"}</>
                          : <>{kb(c.size_bytes)} · Uploaded {fmtDate(c.uploaded_at)}{c.by_name ? ` by ${c.by_name}` : ""}{c.note ? ` · ${c.note}` : ""}</>}
                      </span>
                    </div>
                    <form action="/api/admin/members/cpp" method="post">
                      <input type="hidden" name="id" value={m.id} />
                      <input type="hidden" name="action" value="delete-contract" />
                      <input type="hidden" name="cid" value={c.id} />
                      <button type="submit" className="linkish danger">Delete</button>
                    </form>
                  </li>
                ))}
                {!contracts.length && <li className="muted">{m.cpp_status === "prospect" ? "No contract on file yet." : <span className="status s-flag">Missing contract</span>}</li>}
              </ul>
            </div>
          </div>

          <div className="hero-card" style={{ marginTop: 28 }}>
            <div className="agreement-head">
              <div>
                <h2 className="form-title" style={{ marginBottom: 4 }}>Shelf-Life Tracker</h2>
                <p className="form-sub" style={{ margin: 0 }}>
                  {m.shelf_life_tracker
                    ? <><strong>On.</strong> This member sees the Shelf-Life Tracker tab in their member area, with verified expiration dates for extended rapid test lots.</>
                    : <><strong>Off.</strong> Turn it on to add the Shelf-Life Tracker tab to this member&apos;s area. Lot data comes from the POCT tracker.</>}
                </p>
              </div>
              <form action="/api/admin/members/cpp" method="post">
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="shelf-life" />
                <input type="hidden" name="on" value={m.shelf_life_tracker ? "0" : "1"} />
                <button className={m.shelf_life_tracker ? "btn btn-outline-dark" : "btn btn-primary"} type="submit">{m.shelf_life_tracker ? "Turn off" : "Turn on"}</button>
              </form>
            </div>
          </div>

          {bill && (
            <div className="hero-card" style={{ marginTop: 28 }}>
              <h2 className="form-title" style={{ marginBottom: 4 }}>Stripe billing (from January 1, 2027)</h2>
              <p className="form-sub">
                {bill.set
                  ? bill.cpp_billing_status === "trialing" ? "Card on file. First charge January 1, 2027."
                    : bill.cpp_billing_status === "active" ? "Paid and current."
                    : "Past due in Stripe."
                  : "No card on file."}
                {" "}Monthly charge: ${(bill.monthlyCents / 100).toFixed(0)} ($60 CPP fee + {bill.reps} added rep{bill.reps === 1 ? "" : "s"} × $20).
                {bill.cpp_past_due_since ? ` Past due since ${fmtDay(bill.cpp_past_due_since)}; the account closes at 45 days past due.` : ""}
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
                <form action="/api/admin/members/cpp" method="post">
                  <input type="hidden" name="id" value={m.id} />
                  <input type="hidden" name="action" value="billing-reminder" />
                  <button type="submit" className="btn btn-outline-dark">{bill.set ? "Email link to manage card" : "Email link to add a card"}</button>
                </form>
                {bill.stripe_customer && <a className="btn btn-outline-dark" href={`https://dashboard.stripe.com/customers/${bill.stripe_customer}`} target="_blank" rel="noopener">Open customer in Stripe</a>}
                {bill.cpp_subscription && <a className="btn btn-outline-dark" href={`https://dashboard.stripe.com/subscriptions/${bill.cpp_subscription}`} target="_blank" rel="noopener">Open subscription in Stripe</a>}
              </div>
              <p className="fine-print" style={{ margin: "8px 0 0" }}>
                The email goes to {m.email} (and any alternate emails) with a link to Billing in their member area, where they add or update the card themselves.
                {bill.lastReminder ? ` Last sent ${fmtDate(bill.lastReminder)}.` : ""}
              </p>
            </div>
          )}

          <div className="hero-card" style={{ marginTop: 28 }}>
            <h2 className="form-title" style={{ marginBottom: 4 }}>Alternate emails</h2>
            <p className="form-sub">The member can sign in with {m.email} or any email below, using the same password. Labb email to {m.email} also goes to these.</p>
            <ul className="contract-list">
              {altEmails.map((a) => (
                <li key={a.id}>
                  <div><strong>{a.email}</strong><span className="sub">Added {fmtDate(a.created_at)}</span></div>
                  <form action="/api/admin/members/cpp" method="post">
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="action" value="remove-email" />
                    <input type="hidden" name="alt" value={a.id} />
                    <button type="submit" className="linkish danger">Remove</button>
                  </form>
                </li>
              ))}
              {!altEmails.length && <li className="muted">No alternate emails.</li>}
            </ul>
            {m.role === "member" && (
              <form action="/api/admin/members/cpp" method="post" className="fields" style={{ gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end", marginTop: 12 }}>
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="action" value="add-email" />
                <div className="field"><label htmlFor="alt-email">Add an alternate email</label><input id="alt-email" name="email" type="email" required maxLength={160} /></div>
                <button type="submit" className="btn btn-outline-dark">Add email</button>
              </form>
            )}
          </div>

          <div className="hero-card" style={{ marginTop: 28 }}>
            <h2 className="form-title" style={{ marginBottom: 4 }}>Sales reps</h2>
            <p className="form-sub">Reps the member added from their member area. The member is the first rep (in the $60 fee); each added rep is $20/month on the account&apos;s CPP charge. Removing a rep deletes their login and takes $20 off.</p>
            <ul className="contract-list">
              {reps.map((r) => (
                <li key={r.id}>
                  <div>
                    <strong>{r.name}</strong> · {r.email} · {r.username}
                    <span className="sub">Added {fmtDate(r.created_at)} · {r.status === "invited" ? "Login not set up" : r.status === "disabled" ? "Login off" : r.last_login_at ? `Last signed in ${fmtDate(r.last_login_at)}` : "Active"}{r.status !== "disabled" ? " · $20/mo" : ""}</span>
                  </div>
                  <form action="/api/admin/members/cpp" method="post">
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="action" value="remove-rep" />
                    <input type="hidden" name="rep" value={r.id} />
                    <button type="submit" className="linkish danger">Remove</button>
                  </form>
                </li>
              ))}
              {!reps.length && <li className="muted">No sales reps.</li>}
            </ul>
          </div>

          <div className="hero-card" style={{ marginTop: 28 }}>
            <h2 className="form-title" style={{ marginBottom: 4 }}>Merge accounts</h2>
            <p className="form-sub">Merge another CPP account into this one. This account stays; the other account&apos;s records move here and its login is deleted.</p>
            <MergeCppAccount id={m.id} name={m.clinic || m.name} options={others.map((o) => ({ id: o.id, label: `${o.clinic ? `${o.clinic} · ` : ""}${o.name} (${o.email})` }))} />
          </div>

          {(m.cpp_status === "active" || m.cpp_status === "inactive") && (
            <div className="hero-card" style={{ marginTop: 28 }}>
              <h2 className="form-title" style={{ marginBottom: 4 }}>Terminate CPP contract</h2>
              <p className="form-sub">Ends this member&apos;s CPP contract and emails them a notice you can edit before it sends.</p>
              <TerminateCpp id={m.id} name={m.clinic || m.name} email={m.email} {...terminationEmail(m.name)} />
            </div>
          )}

          <div className="hero-card" style={{ marginTop: 28 }}>
            <h2 className="form-title" style={{ marginBottom: 4 }}>Delete CPP account</h2>
            <p className="form-sub">Removes this member from the CPP and deletes their login. You&apos;ll be asked whether to email them a removal notice.</p>
            <DeleteCppAccount id={m.id} name={m.name} email={m.email} />
          </div>

          <div className="hero-card" style={{ marginTop: 28 }}>
            <h2 className="form-title">History</h2>
            <ul className="contract-list">
              {events.map((e) => (
                <li key={e.id}>
                  <div>
                    <strong>{EVENT_LABEL[e.event] || e.event}</strong>
                    {e.detail ? ` · ${e.event === "cpp_start_date" ? fmtDay(e.detail === "cleared" ? null : e.detail) : e.detail}` : ""}
                    <span className="sub">{fmtDate(e.created_at)}{e.actor ? ` by ${e.actor}` : ""}</span>
                  </div>
                </li>
              ))}
              {!events.length && <li className="muted">Nothing yet.</li>}
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
