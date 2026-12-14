import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { currentMember, type Member } from "@/lib/auth";
import { dbConfigured, sql } from "@/lib/db";
import { AdminBar } from "@/components/AdminBar";
import { activeTemplate } from "@/lib/contracts";

export const metadata: Metadata = { title: "Manage CPP Members", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const fmt = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Never");

export default async function AdminMembers({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; cpp?: string }> }) {
  if (!dbConfigured) redirect("/login?error=unavailable");
  const admin = await currentMember();
  if (!admin) redirect("/login?next=/admin/members");
  if (admin.role !== "admin") redirect("/members");

  const { q = "", show = "current", cpp = "all" } = await searchParams;
  const like = `%${q.toLowerCase().slice(0, 80)}%`;
  const rows = await sql()<(Member & { cpp_status: string; cpp_start: string | null; contracts: number; cpp_fee_status: string | null; cpp_fee_note: string | null; cpp_billing_status: string | null; ag_sent: Date | null; ag_viewed: boolean })[]>`
    select id, username, email, name, clinic, role, status, session_version, created_at, last_login_at, cpp_status,
      (select max(r.sent_at) from contract_requests r where r.member_id = members.id and r.status in ('sent', 'viewed') and r.expires_at > now()) as ag_sent,
      exists (select 1 from contract_requests r where r.member_id = members.id and r.status = 'viewed' and r.expires_at > now()) as ag_viewed,
      to_char(cpp_start_date, 'Mon FMDD, YYYY') as cpp_start,
      (select count(*)::int from member_contracts c where c.member_id = members.id) as contracts,
      cpp_fee_status, cpp_fee_note, cpp_billing_status
    from members
    where role = 'member' and (${q} = '' or lower(name) like ${like} or lower(email) like ${like} or lower(username) like ${like} or lower(coalesce(clinic, '')) like ${like})
      and (${show} = 'all' or (${show} = 'current' and status <> 'disabled') or status = ${show})
      and (${cpp} = 'all' or (role = 'member' and cpp_status = ${cpp})
        or (${cpp} = 'missing' and role = 'member' and cpp_status not in ('prospect', 'terminated')
            and not exists (select 1 from member_contracts mc where mc.member_id = members.id))
        or (${cpp} = 'unpaid' and role = 'member' and cpp_status not in ('prospect', 'terminated') and cpp_fee_status in ('past_due', 'not_billed')))
    order by status = 'disabled', cpp_status not in ('prospect', 'terminated'), status <> 'invited', lower(name)`;
  const counts = await sql()<{ status: string; n: number }[]>`select status, count(*)::int as n from members where role = 'member' and not (status = 'invited' and cpp_status = 'prospect') group by status`;
  const c = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  const cppCounts = await sql()<{ cpp_status: string; n: number }[]>`select cpp_status, count(*)::int as n from members where role = 'member' group by cpp_status`;
  const cc = Object.fromEntries(cppCounts.map((r) => [r.cpp_status, r.n]));
  const template = await activeTemplate();
  const [{ unsent }] = await sql()<{ unsent: number }[]>`
    select count(*)::int as unsent from members m
    where role = 'member' and cpp_status not in ('prospect', 'terminated') and status <> 'disabled'
      and not exists (select 1 from member_contracts c where c.member_id = m.id)
      and not exists (select 1 from contract_requests r where r.member_id = m.id and r.status in ('sent', 'viewed') and r.expires_at > now())`;
  const [{ missing }] = await sql()<{ missing: number }[]>`
    select count(*)::int as missing from members m
    where role = 'member' and cpp_status not in ('prospect', 'terminated') and status <> 'disabled'
      and not exists (select 1 from member_contracts c where c.member_id = m.id)`;
  const [fees] = await sql()<{ current: number; past_due: number; not_billed: number }[]>`
    select count(*) filter (where cpp_fee_status = 'current')::int as current,
           count(*) filter (where cpp_fee_status = 'past_due')::int as past_due,
           count(*) filter (where cpp_fee_status = 'not_billed')::int as not_billed
    from members where role = 'member' and cpp_status not in ('prospect', 'terminated') and status <> 'disabled'`.catch(() => [{ current: 0, past_due: 0, not_billed: 0 }]);
  // Rows on the fee sheet that didn't match a member account.
  const feeUnmatched = await sql()<{ id: string; emails: string; partner: string; status: string }[]>`
    select id::text, emails, partner, status from cpp_fee_sheet where member_id is null order by partner`.catch(() => []);
  const linkable = await sql()<{ id: string; name: string; email: string; clinic: string | null }[]>`
        select id, name, email, clinic from members where role = 'member' and cpp_status not in ('prospect', 'terminated') order by lower(coalesce(clinic, name)), lower(name)`;
  // Signed CPP agreements (PandaDoc, and Fastest Labs Reseller Agreements from Jotform Sign) that could not be tied to a member account.
  const unmatched = await sql()<{ pandadoc_id: string; source: string; partner_company: string; partner_email: string; signed: string; drive_url: string }[]>`
    select pandadoc_id, 'PandaDoc' as source, partner_company, partner_email, to_char(signed_on, 'Mon FMDD, YYYY') as signed, drive_url, signed_on
    from cpp_pandadoc_contracts where member_id is null
    union all
    select drive_id, 'Jotform reseller', partner_company, partner_email, to_char(signed_on, 'Mon FMDD, YYYY'), drive_url, signed_on
    from cpp_jotform_contracts where member_id is null
    order by signed_on desc`.catch(() =>
    sql()<{ pandadoc_id: string; source: string; partner_company: string; partner_email: string; signed: string; drive_url: string }[]>`
      select pandadoc_id, 'PandaDoc' as source, partner_company, partner_email, to_char(signed_on, 'Mon FMDD, YYYY') as signed, drive_url
      from cpp_pandadoc_contracts where member_id is null order by signed_on desc`.catch(() => []));

  // CPP member accounts that share a name: offered for merging until merged or marked "not the same".
  type Dup = { id: string; name: string; name_key: string; email: string; clinic: string | null; status: string; cpp_status: string; cpp_fee_status: string | null; contracts: number; last_login_at: Date | null };
  const dupRows = await sql()<Dup[]>`
    select m.id, m.name, lower(trim(m.name)) as name_key, m.email, m.clinic, m.status, m.cpp_status, m.cpp_fee_status, m.last_login_at,
      (select count(*)::int from member_contracts c where c.member_id = m.id) as contracts
    from members m
    where m.role = 'member' and lower(trim(m.name)) in (
      select lower(trim(name)) from members where role = 'member' group by lower(trim(name)) having count(*) > 1)
      and lower(trim(m.name)) not in (select name_key from cpp_not_duplicates)
    order by lower(trim(m.name)), m.created_at`.catch(() => [] as Dup[]);
  const dupGroups = Object.values(dupRows.reduce<Record<string, Dup[]>>((g, r) => ((g[r.name_key] ??= []).push(r), g), {}));
  const feeLabel = (s: string | null) => (s === "current" ? "Paying" : s === "past_due" ? "Past due" : s === "not_billed" ? "Not billed" : "Fee unknown");

  let flash: { msg: string; link?: string; kind: "ok" | "error" } | null = null;
  try {
    const raw = (await cookies()).get("labb_flash")?.value;
    if (raw) flash = JSON.parse(raw);
  } catch {}

  // Row actions as icon buttons; the label shows as a hover hint and is read by screen readers.
  const ICONS: Record<string, React.ReactNode> = {
    resend: <path d="M3 6h18v12H3zM3 6l9 7 9-7" />,
    reset: <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></>,
    disable: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
    enable: <><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></>,
    promote: <><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" /><path d="M12 9v6M9 12h6" /></>,
    demote: <><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" /><path d="M9 12h6" /></>,
  };
  const act = (id: string, action: string, label: string, danger = false) => (
    <form action="/api/admin/members" method="post" style={{ display: "inline" }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button type="submit" className={`icon-act${danger ? " danger" : ""}`} aria-label={label} data-tip={label}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[action]}</svg>
      </button>
    </form>
  );

  return (
    <>
      <AdminBar title="CPP member accounts" current="/admin/members" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap">
          {flash && (
            <div className={flash.kind === "error" ? "form-error" : "form-ok"} role="status" style={{ marginBottom: 24 }}>
              {flash.msg}
              {flash.link && <input readOnly value={flash.link} className="copy-link" aria-label="Link to send" />}
            </div>
          )}

          {dupGroups.length > 0 && (
            <div className="hero-card" style={{ marginBottom: 24, borderLeft: "4px solid var(--orange)" }}>
              <h2 className="form-title" style={{ marginBottom: 4 }}>Same-name CPP accounts: merge them?</h2>
              <p className="form-sub">These accounts share a member name. If they&apos;re the same member, pick the account to keep and merge the other into it. The kept account gets the other&apos;s contracts, payment status and records, and its email as an alternate sign-in.</p>
              {dupGroups.map((g) => (
                <div key={g[0].name_key} style={{ borderTop: "1px solid #dfe5e5", paddingTop: 12, marginTop: 12 }}>
                  <strong>{g[0].name}</strong>
                  <ul className="contract-list">
                    {g.map((a) => (
                      <li key={a.id} style={{ flexWrap: "wrap", gap: 10 }}>
                        <div>
                          <Link href={`/admin/members/${a.id}`}>{a.clinic || a.name}</Link> · {a.email}
                          <span className="sub">
                            {a.contracts ? `${a.contracts} contract${a.contracts === 1 ? "" : "s"}` : "No contract"} · {feeLabel(a.cpp_fee_status)} · CPP {a.cpp_status} · Login {a.status} · Last sign-in {fmt(a.last_login_at)}
                          </span>
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {g.filter((o) => o.id !== a.id).map((o) => (
                            <form key={o.id} action="/api/admin/members/cpp" method="post">
                              <input type="hidden" name="id" value={a.id} />
                              <input type="hidden" name="action" value="merge" />
                              <input type="hidden" name="from" value={o.id} />
                              <input type="hidden" name="back" value="/admin/members" />
                              <button type="submit" className="btn btn-outline-dark">Keep this one, merge {o.email} into it</button>
                            </form>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <form action="/api/admin/members/cpp" method="post">
                    <input type="hidden" name="id" value={g[0].id} />
                    <input type="hidden" name="action" value="not-duplicate" />
                    <input type="hidden" name="name_key" value={g[0].name_key} />
                    <button type="submit" className="linkish">Not the same member</button>
                  </form>
                </div>
              ))}
            </div>
          )}

          <div className="members-top">
              <div className="stats" >
                <div><strong>{c.active || 0}</strong><span>Active</span></div>
                <div><strong>{c.invited || 0}</strong><span>Invited, not set up</span></div>
                <div><strong>{c.disabled || 0}</strong><span>Disabled</span></div>
                <div><strong>{cc.prospect || 0}</strong><span>CPP prospects</span></div>
                <div><strong>{cc.active || 0}</strong><span>CPP active</span></div>
                <div><strong>{cc.inactive || 0}</strong><span>CPP inactive</span></div>
                <Link href="/admin/members?cpp=terminated" className="stat-link"><strong>{cc.terminated || 0}</strong><span>CPP terminated</span></Link>
                <Link href="/admin/members?cpp=unpaid" className="stat-link"><strong className={fees.past_due + fees.not_billed ? "missing-n" : undefined}>{fees.past_due + fees.not_billed}</strong><span>$60 fee past due or not billed</span></Link>
                <Link href="/admin/members?cpp=missing" className="stat-link"><strong className={missing ? "missing-n" : undefined}>{missing}</strong><span>Missing contract</span></Link>
                <Link href="/admin/members/stripe" className="stat-link"><strong>$</strong><span>Saved cards in Stripe</span></Link>
              </div>
              {template && missing > 0 && (
                <form action="/api/admin/members/cpp" method="post" className="hero-card" style={{ marginBottom: 18 }}>
                  <input type="hidden" name="action" value="send-missing" />
                  <h2 className="form-title" style={{ marginTop: 0 }}>CPP agreement: {missing} {missing === 1 ? "member has" : "members have"} none on file</h2>
                  <p className="form-sub" style={{ marginBottom: 10 }}>
                    Emails each one a signing link for the {template.title} (version {template.version}). They fill in their business name, state, notice address and title, and sign online. You countersign from their page.
                    {unsent < missing ? ` ${missing - unsent} already ${missing - unsent === 1 ? "has" : "have"} an open link and won't be emailed again.` : ""}
                  </p>
                  {unsent > 0 ? (
                    <>
                      <label className="check"><input type="checkbox" name="confirm" value="yes" required /><span>Email the agreement to {unsent} {unsent === 1 ? "member" : "members"} now</span></label>
                      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
                        <button className="btn btn-primary" type="submit">Send agreement to {unsent}</button>
                        <Link href="/admin/members?cpp=missing">See who</Link>
                      </div>
                    </>
                  ) : <p className="fine" style={{ textAlign: "left", margin: 0 }}>Everyone missing an agreement already has an open signing link. <Link href="/admin/members?cpp=missing">See who</Link>, or use Send again on a row.</p>}
                </form>
              )}
              <details className="hero-card add-member" open={rows.length === 0}>
                <summary className="btn btn-primary">+ Add a member</summary>
                <p className="form-sub" style={{ marginTop: 14 }}>Creates the account and emails a setup link. CPP applications from the website go to Leads only; nobody is added here unless you add them.</p>
              <form action="/api/admin/members" method="post" autoComplete="off">
                <input type="hidden" name="action" value="create" />
                <div className="fields add-member-fields">
                  <div className="field"><label htmlFor="a-name">Full name</label><input id="a-name" name="name" required /></div>
                  <div className="field"><label htmlFor="a-email">Email</label><input id="a-email" name="email" type="email" autoComplete="off" required /></div>
                  <div className="field"><label htmlFor="a-clinic">Clinic or business</label><input id="a-clinic" name="clinic" /></div>
                  <div className="field">
                    <label htmlFor="a-user">Username</label>
                    <input id="a-user" name="new_member_username" autoComplete="off" data-lpignore="true" data-1p-ignore="true" placeholder="Defaults to the part of the email before @" pattern="[a-zA-Z0-9._-]{3,40}" />
                  </div>
                  <div className="field">
                    <label htmlFor="a-start">CPP start date</label>
                    <input id="a-start" name="cpp_start" type="date" />
                  </div>
                </div>
                <button className="btn btn-primary" style={{ marginTop: 18 }} type="submit">Create account and send invite</button>
              </form>
              </details>
          </div>

          <div>
              <form method="get" className="admin-search">
                <input name="q" defaultValue={q} placeholder="Search name, email, username or clinic" aria-label="Search members" />
                <select name="show" defaultValue={show} aria-label="Filter by status">
                  <option value="current">Active and invited</option>
                  <option value="active">Active</option>
                  <option value="invited">Invited</option>
                  <option value="disabled">Disabled</option>
                  <option value="all">All, including disabled</option>
                </select>
                <select name="cpp" defaultValue={cpp} aria-label="Filter by CPP status">
                  <option value="all">Any CPP status</option>
                  <option value="prospect">CPP prospect</option>
                  <option value="active">CPP active</option>
                  <option value="inactive">CPP inactive</option>
                  <option value="terminated">CPP terminated</option>
                  <option value="missing">Missing contract</option>
                  <option value="unpaid">$60 fee past due or not billed</option>
                </select>
                <button className="btn btn-outline-dark" type="submit">Filter</button>
              </form>
              <div className="compare-wrap">
                <table className="compare admin-table">
                  <thead>
                    <tr><th scope="col" style={{ textAlign: "left" }}>Member</th><th scope="col">CPP</th><th scope="col">Contract</th><th scope="col">$60/mo fee</th><th scope="col">Account</th><th scope="col">Last sign-in</th><th scope="col">Actions</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.id}>
                        <th scope="row">
                          <Link href={`/admin/members/${m.id}`}>{m.name}</Link>{m.clinic ? <span className="clinic"> · {m.clinic}</span> : null} {m.role === "admin" && <span className="tag plain">Admin</span>}
                          <span className="sub">{m.email} · {m.username}</span>
                        </th>
                        <td>
                          {m.role === "member" ? (
                            <>
                              <span className={`status ${m.cpp_status === "active" ? "s-active" : m.cpp_status === "prospect" ? "s-invited" : m.cpp_status === "terminated" ? "s-flag" : "s-disabled"}`}>{m.cpp_status === "active" ? "Active" : m.cpp_status === "prospect" ? "Prospect" : m.cpp_status === "terminated" ? "Terminated" : "Inactive"}</span>{" "}
                              <span className="inline-sub">{m.cpp_start ? `since ${m.cpp_start}` : "no start date"}</span>
                            </>
                          ) : null}
                        </td>
                        <td>
                          {m.role !== "member" ? null
                            : m.contracts ? <span className="status s-active">Yes{m.contracts > 1 ? ` (${m.contracts})` : ""}</span>
                            : m.cpp_status === "prospect" ? <span className="sub">Not yet</span>
                            : m.cpp_status === "terminated" ? <span className="sub">Terminated</span>
                            : <>
                                <span className="status s-flag" title="No signed CPP agreement on file">Missing</span>
                                {m.ag_sent && <span className="sub" style={{ display: "block" }}>Sent {fmt(m.ag_sent)}{m.ag_viewed ? ", opened" : ""}</span>}
                                {template && m.status !== "disabled" && (
                                  <form action="/api/admin/members/cpp" method="post" style={{ marginTop: 4 }}>
                                    <input type="hidden" name="id" value={m.id} /><input type="hidden" name="action" value="send-contract" /><input type="hidden" name="from" value="list" />
                                    <button type="submit" className="linkish">{m.ag_sent ? "Send again" : "Send agreement"}</button>
                                  </form>
                                )}
                              </>}
                        </td>
                        <td>
                          {m.role !== "member" || m.cpp_status === "prospect" || m.cpp_status === "terminated" ? null
                            : m.cpp_fee_status === "current" ? <span className="status s-active">Paying</span>
                            : m.cpp_fee_status === "past_due" ? <span className="status s-flag" title={m.cpp_fee_note ?? undefined}>Past due</span>
                            : m.cpp_fee_status === "not_billed" ? <span className="status s-flag" title="Not on the CPP monthly fee list">Not billed</span>
                            : <span className="sub">Unknown</span>}
                          {m.role === "member" && m.cpp_billing_status && ["trialing", "active", "past_due", "unpaid"].includes(m.cpp_billing_status) && (
                            <span className="sub" style={{ display: "block" }}>{m.cpp_billing_status === "trialing" ? "Card on file (Jan 1)" : m.cpp_billing_status === "active" ? "Stripe: paid" : "Stripe: past due"}</span>
                          )}
                        </td>
                        <td><span className={`status s-${m.status}`}>{m.status === "invited" ? (m.cpp_status === "prospect" ? "No login yet" : "Invited") : m.status === "active" ? "Active" : "Disabled"}</span></td>
                        <td>{fmt(m.last_login_at)}</td>
                        <td className="acts">
                          {m.status === "invited" && act(m.id, "resend", "Re-send invite")}
                          {m.status === "active" && act(m.id, "reset", "Reset link")}
                          {m.status !== "disabled" && m.id !== admin.id && act(m.id, "disable", "Disable", true)}
                          {m.status === "disabled" && act(m.id, "enable", "Re-enable")}
                          
                        </td>
                      </tr>
                    ))}
                    {!rows.length && <tr><td colSpan={7}>No members match.</td></tr>}
                  </tbody>
                </table>
              </div>
              {feeUnmatched.length > 0 && (
                <details className="hero-card" style={{ marginTop: 28 }}>
                  <summary><strong>{feeUnmatched.length} partner{feeUnmatched.length > 1 ? "s" : ""} on the CPP fee list (11/23/2026) not matched to a member</strong></summary>
                  <p className="form-sub" style={{ marginTop: 10 }}>These emails on Kelly&apos;s monthly fee list don&apos;t match a member account. Pick the member each one pays for and click Link; the member then shows as paying (or past due).</p>
                  <ul className="contract-list">
                    {feeUnmatched.map((u) => (
                      <li key={u.id} style={{ flexWrap: "wrap", gap: 10 }}>
                        <div><strong>{u.partner}</strong><span className="sub">{u.emails.replace(/;/g, ", ")} · {u.status === "past_due" ? "Past due" : "Paying"}</span></div>
                        <form action="/api/admin/members/cpp" method="post" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <input type="hidden" name="action" value="link-fee" />
                          <input type="hidden" name="row" value={u.id} />
                          <select name="id" required aria-label={`Member ${u.partner} pays for`} defaultValue="" style={{ maxWidth: 320 }}>
                            <option value="" disabled>Choose member</option>
                            {linkable.map((o) => <option key={o.id} value={o.id}>{o.clinic ? `${o.clinic} · ` : ""}{o.name} ({o.email})</option>)}
                          </select>
                          <button type="submit" className="btn btn-outline-dark">Link</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {unmatched.length > 0 && (
                <details className="hero-card" style={{ marginTop: 28 }}>
                  <summary><strong>{unmatched.length} signed CPP agreement{unmatched.length > 1 ? "s" : ""} not matched to a member</strong></summary>
                  <p className="form-sub" style={{ marginTop: 10 }}>The signer&apos;s email didn&apos;t match a member account (or alternate email) and the company name didn&apos;t match exactly one member. Pick the member who signed it and click Link; it goes on their Contracts.</p>
                  <ul className="contract-list">
                    {unmatched.map((u) => (
                      <li key={u.pandadoc_id} style={{ flexWrap: "wrap", gap: 10 }}>
                        <div>
                          <a href={u.drive_url} target="_blank" rel="noopener">{u.partner_company}</a>
                          <span className="sub">{u.partner_email} · {u.source} · signed {u.signed}</span>
                        </div>
                        <form action="/api/admin/members/cpp" method="post" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <input type="hidden" name="action" value="link-agreement" />
                          <input type="hidden" name="source" value={u.source.startsWith("Jotform") ? "jotform" : "pandadoc"} />
                          <input type="hidden" name="key" value={u.pandadoc_id} />
                          <select name="id" required aria-label={`Member who signed ${u.partner_company}`} defaultValue="" style={{ maxWidth: 320 }}>
                            <option value="" disabled>Choose member</option>
                            {linkable.map((o) => <option key={o.id} value={o.id}>{o.clinic ? `${o.clinic} · ` : ""}{o.name} ({o.email})</option>)}
                          </select>
                          <button type="submit" className="btn btn-outline-dark">Link</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
          </div>
        </div>
      </section>
    </>
  );
}
