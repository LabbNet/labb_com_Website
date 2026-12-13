import Link from "next/link";
import { redirect } from "next/navigation";
import { Flash } from "@/components/AdminBar";
import { readFlash } from "@/lib/admin";
import { easternToDate } from "@/lib/imageSize";
import { addDays, etParts, fmtDay, fmtTime, hrs, mondayOf, readerLoad, readTeam, requireReads, todayET, upcomingFor } from "@/lib/reads";
import { MAX_BLOCK_DAYS, WEEKDAYS } from "@/lib/readsBlocks";

const day = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "Never");
const when = (s: Date, e: Date) => `${fmtDay(etParts(new Date(s)).date)}, ${fmtTime(s)} to ${fmtTime(e)}`;

// Super read admins: every registered reader in one list, and a form to give one reader a block of time
// (the same hours on chosen weekdays between two dates). Assigned shifts are approved right away.
export default async function ReadsReaders({ searchParams }: { searchParams: Promise<{ member?: string }> }) {
  const a = await requireReads("/reads/readers");
  if (!a.superRead) redirect("/reads");
  const sp = await searchParams;
  const today = todayET();
  const monday = mondayOf(today);
  const from = easternToDate(`${monday}T00:00`)!;
  const to = easternToDate(`${addDays(monday, 7)}T00:00`)!;
  const [teamAll, load, flash] = await Promise.all([readTeam(), readerLoad(from, to), readFlash()]);
  const team = teamAll.filter((t) => t.status !== "disabled");
  const byId = new Map(load.map((l) => [l.member_id, l]));
  const picked = team.find((t) => t.id === sp.member) ?? null;
  const upcoming = picked ? await upcomingFor(picked.id) : [];
  const back = picked ? `/reads/readers?member=${picked.id}` : "/reads/readers";

  return (
    <section className="section" style={{ paddingTop: 28 }}>
      <div className="wrap">
        <Flash flash={flash} />
        <h2 style={{ textAlign: "left", fontSize: "1.2rem", margin: "0 0 12px" }}>Readers ({team.length})</h2>
        <div className="bg-table-wrap">
          <table className="bg-table">
            <thead><tr><th scope="col">Reader</th><th scope="col">Access</th><th scope="col">This week</th><th scope="col">Next shift</th><th scope="col">Last sign-in</th><th scope="col"></th></tr></thead>
            <tbody>
              {team.map((t) => {
                const l = byId.get(t.id);
                return (
                  <tr key={t.id} aria-current={picked?.id === t.id ? "true" : undefined} style={picked?.id === t.id ? { background: "#fdf3ec" } : undefined}>
                    <th scope="row">{t.name}<span className="bg-note">{t.email}</span></th>
                    <td>{t.read_approver ? "Super read admin, approver" : t.read_role === "super" ? "Super read admin" : "Read admin"}{t.status === "invited" ? " · setup link not used yet" : ""}</td>
                    <td>{hrs(l?.hours ?? 0)} h</td>
                    <td>{l?.next_start && l.next_end ? when(l.next_start, l.next_end) : "None scheduled"}</td>
                    <td>{day(t.last_login_at)}</td>
                    <td><Link href={`/reads/readers?member=${t.id}#assign`}>Assign time</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="fine" style={{ textAlign: "left" }}>&quot;This week&quot; counts day shifts in the week of {fmtDay(monday)}; default night coverage isn&apos;t included. Times are Eastern.{(a.approver || a.superadmin) ? <> Add or remove readers on <Link href="/reads/team">Team</Link>.</> : null}</p>

        <div className="rd-grid" id="assign">
          <div className="hero-card rd-card">
            <h2>Assign or remove a block of time</h2>
            <form action="/api/reads" method="post" className="rd-form">
              <input type="hidden" name="back" value={back} />
              <div className="field"><label htmlFor="as-m">Reader</label>
                <select id="as-m" name="member" defaultValue={picked?.id ?? ""}>
                  <option value="">All readers (for Remove)</option>
                  {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div className="rd-times">
                <div className="field"><label htmlFor="as-f">First date</label><input id="as-f" type="date" name="from" required defaultValue={today} /></div>
                <div className="field"><label htmlFor="as-t">Last date</label><input id="as-t" type="date" name="to" required defaultValue={addDays(today, 13)} /></div>
              </div>
              <fieldset className="field rd-days">
                <legend>Days</legend>
                {WEEKDAYS.map((w, i) => (
                  <label key={w}><input type="checkbox" name="days" value={i} defaultChecked={i < 5} /> {w}</label>
                ))}
              </fieldset>
              <div className="rd-times">
                <div className="field"><label htmlFor="as-s">Start</label><input id="as-s" type="time" name="start" required defaultValue="08:00" /></div>
                <div className="field"><label htmlFor="as-e">End</label><input id="as-e" type="time" name="end" required defaultValue="17:00" /></div>
              </div>
              <div className="field"><label htmlFor="as-n">Note (optional)</label><input id="as-n" name="note" maxLength={300} /></div>
              <div className="rd-sel-actions">
                <button className="btn btn-primary" type="submit" name="action" value="assign">Assign</button>
                <button className="btn btn-outline-dark" type="submit" name="action" value="clear">Remove shifts</button>
              </div>
              <p className="fine" style={{ margin: 0 }}>Adds one shift on each chosen day between the two dates (up to {MAX_BLOCK_DAYS} days). An end time earlier than the start runs past midnight; the same start and end time means the whole day. Days the reader is already scheduled at those times are skipped. Shifts are approved right away and the reader gets one email. Remove takes off every shift that overlaps those hours on those days, for the chosen reader or, with All readers, for everyone; night hours included.</p>
            </form>
          </div>

          <div className="rd-card-list">
            <h2>{picked ? `${picked.name}: upcoming shifts` : "Upcoming shifts"}</h2>
            {!picked && <p className="hero-card">Choose a reader to see their upcoming shifts.</p>}
            {picked && !upcoming.length && <p className="hero-card">Nothing scheduled yet.</p>}
            {picked && upcoming.length > 0 && (
              <ul className="rd-list">
                {upcoming.map((s) => (
                  <li key={s.id} className="hero-card">
                    <div className="rd-li-head">
                      <span>{when(s.starts_at, s.ends_at)}</span>
                      <span className="fine">{hrs((new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 3600_000)} h</span>
                      {s.status === "requested" && <span className="status s-contacted">Pending approval</span>}
                    </div>
                    {s.note && <p className="fine" style={{ margin: "4px 0 0", textAlign: "left" }}>{s.note}</p>}
                  </li>
                ))}
              </ul>
            )}
            {picked && <p className="fine" style={{ textAlign: "left" }}>To change or remove one of these, open its week on the <Link href={`/reads?week=${upcoming[0] ? etParts(new Date(upcoming[0].starts_at)).date : today}`}>Schedule</Link>.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
