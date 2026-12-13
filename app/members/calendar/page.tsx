import type { Metadata } from "next";
import { Flash } from "@/components/AdminBar";
import { CopyLink } from "@/components/CopyLink";
import { fmtDate, readFlash } from "@/lib/admin";
import { currentAccount } from "@/lib/auth";
import { sql } from "@/lib/db";
import { leadName, type LeadRow } from "@/lib/leads";
import { DAYS, fmtWhen, hoursFor, kindInfo, minToClock, slugify } from "@/lib/meetings";
import { absoluteUrl } from "@/lib/site";
import { connectionFor, PROVIDERS, providerLabel, providerOn } from "@/lib/calendarConnect";

export const metadata: Metadata = { title: "My calendar", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TIMES = Array.from({ length: 33 }, (_, i) => 360 + i * 30); // 6:00 AM to 10:00 PM

// A CPP member's meeting hours, calendar link and booking page. Prospects book video calls with them
// from their booking page or from a "Send discovery call link" email on one of their leads.
export default async function MemberCalendar() {
  const m = (await currentAccount())!;
  const db = sql();
  const [hours, [cal], upcoming, flash, conn] = await Promise.all([
    hoursFor(m.id),
    db<{ busy_ics_url: string | null; busy_synced_at: Date | null; busy_error: string | null; booking_slug: string | null; n: number }[]>`
      select busy_ics_url, busy_synced_at, busy_error, booking_slug, (select count(*)::int from host_busy b where b.host_id = members.id and b.ends_at > now()) as n
      from members where id = ${m.id}`,
    db<(Pick<LeadRow, "id" | "first_name" | "last_name" | "company" | "email"> & { mid: string; starts_at: Date; room_url: string; kind: string; quote_id: string | null; on_cal: boolean })[]>`
      select l.id, l.first_name, l.last_name, l.company, l.email, g.id::text as mid, g.starts_at, g.room_url, g.kind, g.quote_id::text, (g.cal_event_id is not null) as on_cal
      from lead_meetings g join leads l on l.id = g.lead_id
      where g.host_id = ${m.id} and g.status = 'booked' and g.ends_at > now() order by g.starts_at limit 50`,
    readFlash(),
    connectionFor(m.id),
  ]);
  const anyProvider = PROVIDERS.some((p) => providerOn(p.value));
  const dayRange = (d: number) => hours.find((h) => h.dow === d);
  const slug = cal?.booking_slug || slugify(m.clinic || m.name);
  const page = absoluteUrl(`/schedule/${slug}`);
  const ready = hours.length > 0 && Boolean(cal?.booking_slug);

  return (
    <section className="section" style={{ paddingTop: 32 }}>
      <div className="wrap" style={{ maxWidth: 820 }}>
        <h1 style={{ fontSize: "1.8rem", margin: 0 }}>My calendar</h1>
        <p style={{ margin: "6px 0 18px" }}>Set the hours you take calls and link your calendar. Prospects then pick an open time themselves, and you both get the video meeting link, a calendar invite and reminders.</p>
        <Flash flash={flash} />

        <div className="hero-card" style={{ marginBottom: 20 }}>
          <h2 style={{ fontSize: "1.2rem", margin: "0 0 6px" }}>Your booking page</h2>
          {ready ? (
            <>
              <p className="fine" style={{ textAlign: "left", margin: "0 0 8px" }}>Share this link in your emails, signature or website. Anyone who books becomes one of your leads, and Labb is told.</p>
              <CopyLink url={page} label="Booking page" />
              <p className="fine" style={{ textAlign: "left", margin: "8px 0 0" }}>On any lead in <a href="/members/leads">My leads</a>, <strong>Send discovery call link</strong> emails them a link to book with you.</p>
            </>
          ) : <p className="fine" style={{ textAlign: "left", margin: 0 }}>Set your hours below and save. Your booking page goes live at {page}.</p>}
        </div>

        <div className="hero-card" style={{ marginBottom: 20 }} id="connect">
          <h2 style={{ fontSize: "1.2rem", margin: "0 0 6px" }}>Connected calendar</h2>
          {conn ? (
            <>
              <p style={{ margin: "0 0 6px" }}><strong>{providerLabel(conn.provider)}{conn.account_email ? `: ${conn.account_email}` : ""}</strong></p>
              {conn.error ? <p className="form-error" style={{ margin: "0 0 8px" }}>{conn.error}</p>
                : <p className="fine" style={{ textAlign: "left", margin: "0 0 8px" }}>Connected {fmtDate(conn.connected_at)}. Your busy times are checked every 10 minutes{cal?.busy_synced_at ? ` (last ${fmtDate(cal.busy_synced_at)} ET, ${cal.n} upcoming busy ${cal.n === 1 ? "time" : "times"})` : ""}, and appointments you book here are added to this calendar.</p>}
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                {conn.error && <a className="btn btn-primary btn-sm" href={`/api/members/calendar/connect?provider=${conn.provider}`}>Reconnect</a>}
                <form action="/api/members/calendar" method="post"><input type="hidden" name="action" value="sync" /><button className="linkish" type="submit">Check busy times now</button></form>
                <form action="/api/members/calendar" method="post"><input type="hidden" name="action" value="disconnect" /><button className="linkish" type="submit">Disconnect</button></form>
              </div>
            </>
          ) : (
            <p className="fine" style={{ textAlign: "left", margin: "0 0 10px" }}>Connect your calendar so appointments you book from a quote or a lead land on it, and prospects only see times you&apos;re free.</p>
          )}
          {anyProvider ? (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
              {PROVIDERS.filter((p) => providerOn(p.value) && p.value !== conn?.provider).map((p) => (
                <a key={p.value} className="btn btn-outline-dark" href={`/api/members/calendar/connect?provider=${p.value}`}>{conn ? `Switch to ${p.label}` : `Connect ${p.label}`}</a>
              ))}
            </div>
          ) : !conn && <p className="fine" style={{ textAlign: "left", margin: 0 }}>One-click Google and Outlook connections are coming soon. Until then, paste your calendar link under Meeting hours below.</p>}
          <p className="fine" style={{ textAlign: "left", margin: "10px 0 0" }}>Labb reads only when you&apos;re busy, never titles or attendees, and only adds the appointments you book through Labb.</p>
        </div>

        <h2 style={{ fontSize: "1.2rem", margin: "0 0 10px" }}>Upcoming calls ({upcoming.length})</h2>
        {!upcoming.length ? <p className="fine" style={{ textAlign: "left" }}>No calls booked yet.</p> : (
          <table className="meet-table" style={{ marginBottom: 24 }}>
            <thead><tr><th>When (ET)</th><th>With</th><th>Meeting link</th><th></th></tr></thead>
            <tbody>{upcoming.map((u) => (
              <tr key={`${u.id}-${u.starts_at.toISOString()}`}>
                <td>{fmtWhen(u.starts_at)}</td>
                <td><a href={`/members/leads#lead-${u.id}`}>{leadName(u as unknown as LeadRow)}</a>{u.company && leadName(u as unknown as LeadRow) !== u.company ? <span className="fine">, {u.company}</span> : null}
                  <span className="fine" style={{ display: "block" }}>{kindInfo(u.kind).label}{u.quote_id ? <> · <a href={`/members/sales-quotes/${u.quote_id}`}>from a quote</a></> : null}{u.on_cal ? " · on your calendar" : ""}</span></td>
                <td><a href={u.room_url} target="_blank" rel="noreferrer">{u.room_url}</a></td>
                <td><form action="/api/members/calendar" method="post"><input type="hidden" name="action" value="cancel" /><input type="hidden" name="meeting" value={u.mid} /><button className="linkish" type="submit">Cancel</button></form></td>
              </tr>
            ))}</tbody>
          </table>
        )}

        <form action="/api/members/calendar" method="post" className="hero-card" id="hours">
          <h2 style={{ fontSize: "1.2rem", margin: "0 0 6px" }}>Meeting hours</h2>
          <p className="fine" style={{ textAlign: "left", marginTop: 0 }}>Eastern time. Prospects can book any open 30 minute time inside these hours, up to 90 days out. Today and the next two business days are closed to booking. 15 minutes stay free before and after every call and calendar appointment.</p>
          <div className="hours-grid">
            {DAYS.map((d, i) => {
              const r = dayRange(i);
              return (
                <div className="hours-row" key={d}>
                  <strong>{d}</strong>
                  <select name={`s${i}`} defaultValue={r ? String(r.start_min) : ""} aria-label={`${d} start`}>
                    <option value="">Not available</option>
                    {TIMES.map((t) => <option key={t} value={t}>{minToClock(t)}</option>)}
                  </select>
                  <select name={`e${i}`} defaultValue={r ? String(r.end_min) : ""} aria-label={`${d} end`}>
                    <option value="">to</option>
                    {TIMES.map((t) => <option key={t} value={t}>{minToClock(t)}</option>)}
                  </select>
                </div>
              );
            })}
          </div>

          <div className="field outlook-sync" style={{ marginTop: 18 }}>
            <label htmlFor="ics">{conn ? "Another calendar's link (optional, e.g. Apple iCloud)" : "Calendar link (blocks the times you're already busy)"}</label>
            <input id="ics" name="busy_ics_url" type="url" maxLength={1000} defaultValue={cal?.busy_ics_url || ""} placeholder="https://.../calendar.ics" />
            <span className="fine" style={{ textAlign: "left", display: "block" }}>
              {conn && !cal?.busy_ics_url ? "Not needed while your calendar is connected above." : cal?.busy_ics_url
                ? cal.busy_error ? <strong style={{ color: "#9a3412" }}>Last sync failed: {cal.busy_error}</strong>
                : <>Synced {cal.busy_synced_at ? `${fmtDate(cal.busy_synced_at)} ET` : "soon"}. {cal.n} upcoming busy {cal.n === 1 ? "time" : "times"} blocked. Syncs every 10 minutes.</>
                : "Not linked. Prospects see your hours minus calls booked here, so link your calendar to avoid double bookings."}
            </span>
            <details className="outlook-how">
              <summary>Outlook: how to get your calendar link</summary>
              <ol>
                <li>Open Outlook on the web (outlook.office.com) and click the gear icon for <strong>Settings</strong>.</li>
                <li>Go to <strong>Calendar</strong>, then <strong>Shared calendars</strong>.</li>
                <li>Under <strong>Publish a calendar</strong>, choose <strong>Calendar</strong> and <strong>Can view when I&apos;m busy</strong>, then click <strong>Publish</strong>.</li>
                <li>Copy the <strong>ICS</strong> link (it ends in .ics), paste it here and save.</li>
              </ol>
            </details>
            <details className="outlook-how">
              <summary>Google Calendar: how to get your calendar link</summary>
              <ol>
                <li>Open Google Calendar on a computer and click the gear icon, then <strong>Settings</strong>.</li>
                <li>On the left, under <strong>Settings for my calendars</strong>, click your calendar.</li>
                <li>Scroll to <strong>Integrate calendar</strong> and copy the <strong>Secret address in iCal format</strong>.</li>
                <li>Paste it here and save.</li>
              </ol>
              <p className="fine" style={{ textAlign: "left" }}>Labb reads only the start and end times of your appointments, never titles or attendees. Keep the link private.</p>
            </details>
            <details className="outlook-how">
              <summary>Apple iCloud: how to get your calendar link</summary>
              <ol>
                <li>On iCloud.com, open <strong>Calendar</strong> and click the share icon next to your calendar.</li>
                <li>Turn on <strong>Public Calendar</strong> and copy the link (it starts with webcal://).</li>
                <li>Paste it here and save.</li>
              </ol>
            </details>
          </div>

          <div className="field" style={{ marginTop: 18 }}>
            <label htmlFor="slug">Booking page address</label>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="fine">{absoluteUrl("/schedule/")}</span>
              <input id="slug" name="booking_slug" maxLength={40} defaultValue={slug} pattern="[A-Za-z0-9\-]{3,40}" style={{ flex: "1 1 200px", minHeight: 40, border: "1px solid var(--gray)", borderRadius: 8, padding: "6px 10px" }} />
            </div>
            <span className="fine" style={{ textAlign: "left", display: "block" }}>Letters, numbers and dashes, for example your clinic name.</span>
          </div>

          <div style={{ display: "flex", gap: 14, alignItems: "center", marginTop: 16, flexWrap: "wrap" }}>
            <button className="btn btn-primary" type="submit">Save</button>
            {cal?.busy_ics_url && <button className="linkish" type="submit" name="action" value="sync" formNoValidate>Sync calendar now</button>}
          </div>
        </form>
      </div>
    </section>
  );
}
