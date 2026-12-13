import { currentAccount, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go, safePath } from "@/lib/http";
import { syncHostCalendar } from "@/lib/calsync";
import { cancelMemberMeeting, isMemberSlug, slugify } from "@/lib/meetings";
import { disconnect } from "@/lib/calendarConnect";

// A CPP member saves their meeting hours, calendar link and booking page address.
export async function POST(req: Request) {
  const m = await currentAccount();
  if (!m) return go(req, "/login?next=/members/calendar");
  if (!(await sameOrigin())) return go(req, "/members/calendar");
  const back = "/members/calendar";
  const flash = (msg: string, k: "ok" | "error" = "ok") => setFlash(msg, k, undefined, "/members");
  const fd = await req.formData();
  const db = sql();

  if (field(fd, "action", 20) === "disconnect") {
    await disconnect(m.id);
    await syncHostCalendar(m.id); // falls back to a pasted calendar link, if any
    await flash("Calendar disconnected. Labb no longer reads it or adds appointments to it.");
    return go(req, back);
  }
  if (field(fd, "action", 20) === "cancel") {
    const ok = await cancelMemberMeeting(m.id, field(fd, "meeting", 20).replace(/\D/g, "") || "0");
    await flash(ok ? "Appointment cancelled. Your prospect was emailed, and it's off your calendar." : "That appointment was already cancelled or has passed.", ok ? "ok" : "error");
    return go(req, safePath(field(fd, "back", 200), back));
  }
  if (field(fd, "action", 20) === "sync") {
    const r = await syncHostCalendar(m.id);
    await flash(r.ok ? `Calendar synced: ${r.count} busy ${r.count === 1 ? "time" : "times"} blocked.` : `Calendar sync failed: ${r.error}`, r.ok ? "ok" : "error");
    return go(req, back);
  }

  const rows: { dow: number; s: number; e: number }[] = [];
  for (let d = 0; d < 7; d++) {
    const s = field(fd, `s${d}`, 5), e = field(fd, `e${d}`, 5);
    if (!s) continue;
    const sn = Number(s), en = Number(e);
    if (!Number.isInteger(sn) || !Number.isInteger(en) || en <= sn || sn < 0 || en > 1440) {
      await flash("Each day you're available needs an end time after its start time.", "error");
      return go(req, back);
    }
    rows.push({ dow: d, s: sn, e: en });
  }
  const ics = field(fd, "busy_ics_url", 1000).trim().replace(/^webcals?:\/\//i, "https://");
  if (ics && !/^https:\/\/[^\s<>"]+$/.test(ics)) {
    await flash("The calendar link must be the ICS link that starts with https:// (or webcal://).", "error");
    return go(req, back);
  }
  const slug = slugify(field(fd, "booking_slug", 60) || m.clinic || m.name);
  if (!isMemberSlug(slug)) {
    await flash("Your booking page address needs 3 to 40 letters, numbers or dashes.", "error");
    return go(req, back);
  }
  const [taken] = await db<{ id: string }[]>`select id from members where lower(booking_slug) = ${slug} and id <> ${m.id}`;
  if (taken || /^[a-z]{1,30}$/.test(slug) && (await db`select 1 from members where role = 'admin' and lower(split_part(name, ' ', 1)) = ${slug}`).length) {
    await flash(`The booking page address "${slug}" is taken. Try another, for example with your city.`, "error");
    return go(req, back);
  }
  await db.begin(async (tx) => {
    await tx`delete from meeting_hours where member_id = ${m.id}`;
    for (const r of rows) await tx`insert into meeting_hours (member_id, dow, start_min, end_min) values (${m.id}, ${r.dow}, ${r.s}, ${r.e})`;
    await tx`update members set busy_ics_url = ${ics || null}, booking_slug = ${slug} where id = ${m.id}`;
  });
  const r = await syncHostCalendar(m.id);
  const synced = ics ? (r.ok ? ` Calendar synced: ${r.count} busy ${r.count === 1 ? "time" : "times"} blocked.` : ` Calendar sync failed: ${r.error}`) : "";
  await flash((rows.length ? "Meeting hours saved." : "Meeting hours cleared. No one can book with you until you set hours.") + synced, ics && !r.ok ? "error" : "ok");
  return go(req, back);
}
