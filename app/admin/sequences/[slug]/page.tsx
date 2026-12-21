import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { SeqStepEditor } from "@/components/SeqStepEditor";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { EMPLOYER_TYPES, GROUPS, groupLabel } from "@/lib/crm";
import { getSetting } from "@/lib/leads";
import { FORMAT_HELP, MERGE_HELP } from "@/lib/seqRender";
import { CAMPAIGN, CLINIC_CAMPAIGN, CAMPAIGN_AUTO_KEY, customStats, getCustom, recipientsFor, runsFor, sampleFooter, sampleVars, type Step } from "@/lib/sequences";
import { lastEventAt, pct } from "@/lib/emailStats";
import { site } from "@/lib/site";

export const metadata: Metadata = { title: "Edit sequence", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SP = { tab?: string; group?: string; industry?: string; state?: string; q?: string; source?: string; status?: string };
const TABS = [["emails", "Emails"], ["recipients", "Choose recipients"], ["people", "People in it"], ["analytics", "Analytics"], ["settings", "Settings"]] as const;
const SHOW = 300;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

export default async function EditSequence({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const { slug } = await params;
  const admin = await requireAdmin(`/admin/sequences/${slug}`);
  const sp = await searchParams;
  const c = await getCustom(slug);
  if (!c || c.seq.archived) notFound();
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "emails";
  const flash = await readFlash();
  const footer = sampleFooter(c.seq.footer_why, c.seq.cpp);
  const varsBy = Object.fromEntries([["Not known (default)", sampleVars(null, c.seq.cpp)], ...["Construction", "Manufacturing", "Logistics and warehousing", "Healthcare", "Hospitality"].map((i) => [i, sampleVars(i, c.seq.cpp)])]);
  const href = (t: string) => `/admin/sequences/${slug}?tab=${t}`;
  const thanks = c.steps.filter((x) => x.kind !== "email");

  return (
    <>
      <AdminBar title="Email sequences" current="/admin/sequences" />
      <section className="section" style={{ paddingTop: 28 }}>
        <div className="wrap">
          <p className="fine" style={{ textAlign: "left", margin: "0 0 6px" }}><Link href="/admin/sequences">← Email sequences</Link></p>
          <h1 style={{ fontSize: "1.8rem", margin: "0 0 4px" }}>{c.seq.name}</h1>
          <p style={{ margin: "0 0 14px", color: "var(--muted)" }}>{c.seq.cpp && <span className="tag plain" style={{ marginRight: 8 }}>CPP members</span>}From <strong>{c.seq.from_name}</strong>{c.seq.cpp ? " (or the member's clinic via Labb)" : ""}, replies to {c.seq.reply_to}{c.seq.cpp ? " (or the member)" : ""} · {c.emails.length} {c.emails.length === 1 ? "email" : "emails"} on days {c.emails.map((e) => e.day).join(", ")}</p>
          <form action="/api/admin/sequences" method="post" className={`seq-pause${c.seq.paused ? " on" : ""}`}>
            <input type="hidden" name="action" value={c.seq.paused ? "resume" : "pause"} /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value={href(tab)} />
            {c.seq.paused
              ? <span><strong>Paused</strong>{c.seq.paused_at ? ` since ${fmtDate(c.seq.paused_at)}` : ""}. No emails go out. People can still be added; they start when you resume.</span>
              : <span><strong>Sending.</strong> Emails go out at 1 PM Eastern on weekdays.</span>}
            <button className={`btn btn-sm ${c.seq.paused ? "btn-primary" : "btn-outline-dark"}`} type="submit">{c.seq.paused ? "Resume sending" : "Pause sending"}</button>
          </form>
          <nav className="lp-tabs" aria-label="Sequence sections">
            {TABS.map(([k, label]) => <Link key={k} href={href(k)} aria-current={tab === k ? "page" : undefined}>{label}</Link>)}
          </nav>
          <Flash flash={flash} />

          {tab === "emails" && (
            <>
              <div className="hero-card seq-timeline">
                <h2>Timing</h2>
                <p className="fine" style={{ textAlign: "left", marginTop: 0 }}>Every person starts on their own day. These days count from that start. Change a day in an email below and every scheduled copy of it moves to match. Emails go out at 1 PM Eastern on weekdays only. One that lands on a Saturday or Sunday goes out Monday, and nobody gets two on the same day.</p>
                <ol className="seq-tl">
                  {c.emails.map((e, i) => <li key={e.id}><a href={`#step-${e.id}`}><span className="seq-day">Day {e.day}</span> Email {i + 1}: {e.subject}</a></li>)}
                </ol>
                <details className="seq-help"><summary>How to write and format emails</summary>
                  <div className="seq-help-grid">
                    <div><strong>Formatting</strong><ul>{FORMAT_HELP.map(([a, b]) => <li key={a}><code>{a}</code> {b}</li>)}</ul></div>
                    <div><strong>Merge fields</strong><ul>{MERGE_HELP.map(([a, b]) => <li key={a}><code>{a}</code> {b}</li>)}</ul></div>
                  </div>
                  <p className="fine" style={{ textAlign: "left" }}>Every email gets the Labb header, and a footer with the company address and an unsubscribe link. You don&apos;t need to add them.</p>
                </details>
              </div>
              {c.emails.map((s, i) => <SeqStepEditor key={`${s.id}-${s.day}-${s.subject.length}-${s.body.length}`} slug={slug} step={s} n={i + 1} varsBy={varsBy} footer={footer} logo={`${site.url}/brand/labb-logo-white.png`} canDelete={c.emails.length > 1} />)}
              <form action="/api/admin/sequences" method="post" className="seq-add">
                <input type="hidden" name="action" value="step-add" /><input type="hidden" name="slug" value={slug} />
                <button className="btn btn-outline-dark" type="submit">+ Add an email</button>
              </form>

              <h2 style={{ fontSize: "1.25rem", marginTop: 34 }}>Thank-you emails</h2>
              <p style={{ marginTop: 0, maxWidth: 780 }}>When someone in this sequence downloads a guidebook or requests a quote, the rest of their emails are canceled and this goes out instead. Without one, the sequence just stops.</p>
              {thanks.map((s) => <SeqStepEditor key={`${s.id}-${s.subject.length}-${s.body.length}`} slug={slug} step={s} n={0} varsBy={varsBy} footer={footer} logo={`${site.url}/brand/labb-logo-white.png`} canDelete />)}
              <div className="seq-add">
                {(["thanks-download", "thanks-quote"] as const).filter((k) => !thanks.some((t) => t.kind === k)).map((k) => (
                  <form key={k} action="/api/admin/sequences" method="post">
                    <input type="hidden" name="action" value="thanks-add" /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="kind" value={k} />
                    <button className="btn btn-outline-dark btn-sm" type="submit">+ Thank-you for {k === "thanks-download" ? "a guidebook download" : "a quote request"}</button>
                  </form>
                ))}
              </div>
            </>
          )}

          {tab === "recipients" && <Recipients slug={slug} sp={sp} name={c.seq.name} firstDay={c.emails[0]?.day ?? 0} />}
          {tab === "analytics" && <Analytics slug={slug} emails={c.emails} />}
          {tab === "people" && <People slug={slug} sp={sp} auto={slug === CAMPAIGN ? await getSetting(CAMPAIGN_AUTO_KEY) : null} />}

          {tab === "settings" && (
            <div className="hero-card seq-settings">
              <form action="/api/admin/sequences" method="post" className="crm-form">
                <input type="hidden" name="action" value="settings" /><input type="hidden" name="slug" value={slug} />
                <div className="field"><label htmlFor="st-name">Name</label><input id="st-name" name="name" defaultValue={c.seq.name} required minLength={3} maxLength={120} /></div>
                <div className="field"><label htmlFor="st-desc">Description <span className="fine">(for the team)</span></label><input id="st-desc" name="description" defaultValue={c.seq.description || ""} maxLength={400} /></div>
                <div className="crm-2">
                  <div className="field"><label htmlFor="st-from">From name</label><input id="st-from" name="from_name" defaultValue={c.seq.from_name} required maxLength={80} /><span className="fine">Sent from info@mail.labb.com.</span></div>
                  <div className="field"><label htmlFor="st-reply">Replies go to</label><input id="st-reply" name="reply_to" type="email" defaultValue={c.seq.reply_to} required maxLength={160} /></div>
                </div>
                <div className="field"><label htmlFor="st-why">Footer line</label><input id="st-why" name="footer_why" defaultValue={c.seq.footer_why || ""} maxLength={300} /><span className="fine">Why the reader is getting this. The company address and unsubscribe link are always added.</span></div>
                <label className="check" style={{ margin: "4px 0 14px", display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <input type="checkbox" name="cpp" defaultChecked={c.seq.cpp} />
                  <span><strong>Available to CPP members</strong><br /><span className="fine">Members can start it for their own leads from Leads in the CPP portal. Their emails go out as &ldquo;Their clinic via Labb&rdquo;, replies go to the member, and the member merge fields fill in with their name, clinic, contact details and booking page. The preview shows a sample member.</span></span>
                </label>
                <button className="btn btn-primary" type="submit">Save settings</button>
              </form>
              {slug !== CAMPAIGN && (
                <form action="/api/admin/sequences" method="post" style={{ marginTop: 20 }}>
                  <input type="hidden" name="action" value="archive" /><input type="hidden" name="slug" value={slug} />
                  <button className="btn btn-outline-dark btn-sm" type="submit">Archive this sequence</button>
                </form>
              )}
            </div>
          )}
          <p className="fine" style={{ textAlign: "left", marginTop: 24 }}>Signed in as {admin.name}. Tests go to {admin.email}.</p>
        </div>
      </section>
    </>
  );
}

async function Recipients({ slug, sp, name, firstDay }: { slug: string; sp: SP; name: string; firstDay: number }) {
  const f = { group: sp.group || "", industry: sp.industry || "", state: (sp.state || "").slice(0, 2), q: (sp.q || "").slice(0, 100), source: ["lead", "contact"].includes(sp.source || "") ? sp.source! : "" };
  const filtered = Object.values(f).some(Boolean);
  const { rows, total } = filtered ? await recipientsFor(slug, f, SHOW) : { rows: [], total: 0 };
  return (
    <>
      <div className="hero-card seq-rec">
        <h2>Who should get {name}?</h2>
        <p className="fine" style={{ textAlign: "left", marginTop: 0 }}>Pick a group, narrow it down, or search for one person. Only people who can get it are listed: unsubscribes, people who already had this sequence, clients, CPP members and their leads, and lost or not-qualified leads are left out.</p>
        <form method="get" className="crm-search seq-filter">
          <input type="hidden" name="tab" value="recipients" />
          <select name="group" defaultValue={f.group} aria-label="Group"><option value="">Any group</option>{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select name="industry" defaultValue={f.industry} aria-label="Employer type"><option value="">Any employer type</option><option value="unknown">Not recorded</option>{EMPLOYER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          <input name="state" defaultValue={f.state} maxLength={2} placeholder="State" aria-label="State" />
          <select name="source" defaultValue={f.source} aria-label="Source"><option value="">Leads and contacts</option><option value="lead">Leads only</option><option value="contact">Imported contacts only</option></select>
          <input name="q" defaultValue={f.q} placeholder="Name, email or company" aria-label="Search" />
          <button className="btn btn-primary" type="submit">Find people</button>
        </form>
      </div>

      {filtered && (
        <form action="/api/admin/sequences" method="post" className="hero-card seq-pick">
          <input type="hidden" name="action" value="enroll" /><input type="hidden" name="slug" value={slug} />
          {Object.entries(f).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <p style={{ marginTop: 0 }}><strong>{total.toLocaleString("en-US")}</strong> {total === 1 ? "person matches" : "people match"}{f.group ? ` in ${groupLabel(f.group)}` : ""}.{total > SHOW ? ` Showing the first ${SHOW}.` : ""}</p>
          {!rows.length ? <p className="fine">No one matches. Try a wider filter.</p> : (
            <>
              <div className="seq-scope">
                <label><input type="radio" name="scope" value="selected" defaultChecked /> Only the people I check below</label>
                <label><input type="radio" name="scope" value="all" /> Everyone who matches ({total.toLocaleString("en-US")})</label>
              </div>
              <div className="camp-list seq-list">
                {rows.map((r) => (
                  <label key={r.key}><input type="checkbox" name="keys" value={r.key} />
                    <span><strong>{r.company || r.name || r.email}</strong>{r.company && r.name ? `, ${r.name}` : ""} <span className="fine">{r.email}{r.state ? ` · ${r.state}` : ""} · {r.groups.map(groupLabel).join(", ")}{r.industry ? ` · ${r.industry}` : ""}{r.lead_id ? " · lead" : ""}</span></span>
                  </label>
                ))}
              </div>
              <fieldset className="seq-when">
                <legend>When</legend>
                <label><input type="radio" name="when" value="now" defaultChecked /> Start now{firstDay === 0 ? " (the first email goes out at the next weekday 1 PM Eastern)" : ""}</label>
                <label><input type="radio" name="when" value="date" /> Start on <input type="date" name="date" min={today()} defaultValue={today()} /> (emails go out at 1 PM Eastern)</label>
                <label><input type="checkbox" name="limit" value="1" /> Start at most <input type="number" name="per_day" min={1} max={5000} defaultValue={25} /> new people a day <span className="fine">(the rest start on the following weekdays; good for large groups)</span></label>
              </fieldset>
              <label className="qp-check"><input type="checkbox" name="confirm" value="1" required /> Start {name} for the people chosen above.</label>
              <button className="btn btn-primary" type="submit">Start the sequence</button>
            </>
          )}
        </form>
      )}
    </>
  );
}

async function People({ slug, sp, auto }: { slug: string; sp: SP; auto: string | null }) {
  const status = ["active", "completed", "converted", "stopped", "unsubscribed"].includes(sp.status || "") ? sp.status! : "";
  const runs = await runsFor(slug, status);
  const label: Record<string, string> = { active: "In progress", completed: "Got every email", converted: "Ended early", stopped: "Stopped", unsubscribed: "Unsubscribed" };
  return (
    <>
      {(slug === CAMPAIGN || slug === CLINIC_CAMPAIGN) && (
        <p className="hero-card fine" style={{ textAlign: "left" }}><strong>Website forms:</strong> everyone who fills in a form on labb.com is added automatically: {slug === CAMPAIGN ? "employers, delivery companies included" : "clinics, TPAs, labs and testing businesses"}. Guidebook downloads and quote requests too. Not Quick Test orders, CPP members&apos; leads, clients or closed leads.</p>
      )}
      <p className="fine" style={{ textAlign: "left", margin: "0 0 6px" }}>Export: <a href={`/api/admin/sequences/export?slug=${slug}&sent=1`}>people sent at least one email (CSV)</a> · <a href={`/api/admin/sequences/export?slug=${slug}`}>everyone (CSV)</a> · <a href={`/api/admin/sequences/export?slug=${slug}&sent=1&test=100`}>100-record verification test (50 bounced, 50 delivered)</a>. Includes delivered, bounced with the reason, opened and clicked.</p>
      <p className="lp-filter">
        {[["", "Everyone"], ...Object.entries(label)].map(([k, l]) => <Link key={k} href={`/admin/sequences/${slug}?tab=people${k ? `&status=${k}` : ""}`} aria-current={status === k ? "page" : undefined}>{l}</Link>)}
      </p>
      {!runs.length ? <p className="hero-card">No one {status ? "here" : "has started this sequence yet"}. <Link href={`/admin/sequences/${slug}?tab=recipients`}>Choose recipients</Link></p> : (
        <div className="bg-table-wrap">
          <table className="bg-table">
            <thead><tr><th>Person</th><th>Starts</th><th>Sent</th><th>Next email</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td><Link href={r.lead_id ? `/admin/leads/${r.lead_id}` : `/admin/crm/p/${encodeURIComponent(r.email)}`}>{r.company || r.name || r.email}</Link><span className="bg-note">{r.email}{r.starter ? ` · added by ${r.starter}` : " · added automatically"}</span></td>
                  <td>{fmtDate(r.start_at)}</td>
                  <td>{r.sent}</td>
                  <td>{r.next_due ? fmtDate(r.next_due) : <span className="fine">None</span>}</td>
                  <td>{label[r.status] || r.status}{r.exit_reason && <span className="bg-note">{r.exit_reason}</span>}</td>
                  <td>{r.status === "active" && (
                    <form action="/api/admin/sequences" method="post"><input type="hidden" name="action" value="stop" /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="run" value={r.id} /><button className="linkish" type="submit">Stop</button></form>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

async function Analytics({ slug, emails }: { slug: string; emails: Step[] }) {
  const [st, last] = await Promise.all([customStats(slug), lastEventAt()]);
  const total = st.outcomes.reduce((a, o) => a + o.n, 0);
  const by = (status: string) => st.outcomes.filter((o) => o.status === status).reduce((a, o) => a + o.n, 0);
  const exits = st.outcomes.filter((o) => o.status === "converted");
  const anySent = st.perStep.some((p) => p.sent > 0);
  return (
    <>
      <div className="stats seq-stats">
        <div><strong>{total}</strong><span>People started</span></div>
        <div><strong>{by("active")}</strong><span>In progress</span></div>
        <div><strong>{by("completed")}</strong><span>Got every email</span></div>
        <div><strong>{by("converted")}</strong><span>Downloaded or asked for a quote</span></div>
        <div><strong>{by("stopped")}</strong><span>Stopped</span></div>
        <div><strong>{st.unsubscribed}</strong><span>Unsubscribed</span></div>
      </div>
      {exits.length > 0 && <p className="fine" style={{ textAlign: "left" }}>Ended early: {exits.map((x) => `${x.exit_reason || "other"} (${x.n})`).join(" · ")}</p>}

      <div className="hero-card seq-an">
        <h2>Each email</h2>
        {!anySent ? <p className="fine">Nothing sent yet. Numbers appear after the first emails go out.</p> : (
          <div className="bg-table-wrap">
            <table className="bg-table">
              <thead><tr><th>Email</th><th>Sent</th><th>Delivered</th><th>Opened</th><th>Clicked</th><th>Bounced</th><th>Spam reports</th></tr></thead>
              <tbody>
                {emails.map((e, i) => {
                  const r = st.perStep.find((p) => Number(p.step) === e.id);
                  const base = r ? r.delivered || r.sent : 0;
                  return (
                    <tr key={e.id}>
                      <td><strong>Email {i + 1}</strong> <span className="fine">day {e.day}</span><span className="bg-note">{e.subject}</span></td>
                      <td>{r?.sent ?? 0}{r?.failed ? <span className="bg-note">{r.failed} failed</span> : null}</td>
                      <td>{r?.delivered ?? 0}</td>
                      <td>{r?.opened ?? 0} <span className="fine">{pct(r?.opened ?? 0, base)}</span></td>
                      <td>{r?.clicked ?? 0} <span className="fine">{pct(r?.clicked ?? 0, base)}</span></td>
                      <td>{r?.bounced ?? 0}</td>
                      <td>{r?.spam ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="fine" style={{ textAlign: "left", margin: "10px 0 0" }}>Opens are a rough signal: some email apps open every message automatically and some block tracking. Clicks are the reliable number. {last ? `Last event from SendGrid: ${fmtDate(last)} ET.` : "No events have arrived from SendGrid yet."}</p>
      </div>

      <div className="seq-an-grid">
        <div className="hero-card seq-an">
          <h2>Links clicked</h2>
          {!st.links.length ? <p className="fine">No clicks yet.</p> : (
            <table className="bg-table"><thead><tr><th>Link</th><th>People</th><th>Clicks</th></tr></thead>
              <tbody>{st.links.map((l) => <tr key={l.url}><td style={{ wordBreak: "break-all" }}>{l.url.replace(/^https?:\/\/(www\.)?/, "")}</td><td>{l.people}</td><td>{l.clicks}</td></tr>)}</tbody></table>
          )}
        </div>
        <div className="hero-card seq-an">
          <h2>Who clicked</h2>
          <p className="fine" style={{ textAlign: "left", marginTop: 0 }}>Your warmest follow-ups.</p>
          {!st.clickers.length ? <p className="fine">No one yet.</p> : (
            <ul className="seq-clickers">{st.clickers.map((c) => (
              <li key={c.email}><Link href={c.lead_id ? `/admin/leads/${c.lead_id}` : `/admin/crm/p/${encodeURIComponent(c.email)}`}>{c.company || c.name || c.email}</Link>
                <span className="fine">{c.email} · {c.clicks} {c.clicks === 1 ? "click" : "clicks"} · {fmtDate(c.last)}</span></li>
            ))}</ul>
          )}
        </div>
      </div>
    </>
  );
}
