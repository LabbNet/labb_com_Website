import "server-only";
import { sql } from "@/lib/db";
import { busyFromIcs } from "@/lib/ics";
import { busyTimes, graphOn } from "@/lib/msgraph";
import { connectedBusy } from "@/lib/calendarConnect";

// Reads each team member's published Outlook calendar (free/busy link) and stores their busy times,
// so the booking page never offers a time they're already booked in Outlook.
const DAYS_AHEAD = 95;

export async function syncHostCalendar(hostId: string): Promise<{ ok: boolean; count: number; error?: string }> {
  const db = sql();
  const [h] = await db<{ busy_ics_url: string | null; email: string }[]>`select busy_ics_url, email from members where id = ${hostId}`;
  // A CPP member who connected Google Calendar or Outlook with one click: read it directly.
  const [conn] = await db<{ n: number }[]>`select 1 as n from member_calendars where member_id = ${hostId}`.catch(() => []);
  if (conn) {
    try {
      const busy = await connectedBusy(hostId, new Date(Date.now() - 86400000), new Date(Date.now() + DAYS_AHEAD * 86400000));
      if (busy) {
        await save(hostId, busy);
        return { ok: true, count: busy.length };
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : "The connected calendar couldn't be read.";
      await db`update members set busy_error = ${error.slice(0, 300)} where id = ${hostId}`;
      if (!h?.busy_ics_url) return { ok: false, count: 0, error };
    }
  }
  // Microsoft 365 connected: read the Outlook calendar directly (no published link needed).
  if (h && graphOn() && /@labb\.com$/i.test(h.email)) {
    try {
      const busy = await busyTimes(h.email, new Date(Date.now() - 86400000), new Date(Date.now() + DAYS_AHEAD * 86400000));
      await save(hostId, busy);
      return { ok: true, count: busy.length };
    } catch (e) {
      const error = e instanceof Error ? e.message : "Outlook couldn't be read.";
      await db`update members set busy_error = ${error.slice(0, 300)} where id = ${hostId}`;
      if (!h.busy_ics_url) return { ok: false, count: 0, error };
    }
  }
  if (!h?.busy_ics_url) {
    await db`delete from host_busy where host_id = ${hostId}`;
    return { ok: true, count: 0 };
  }
  try {
    const url = h.busy_ics_url.replace(/^webcals?:\/\//i, "https://");
    const res = await fetch(url, { headers: { Accept: "text/calendar" }, signal: AbortSignal.timeout(20000), cache: "no-store" });
    if (!res.ok) throw new Error(`The calendar link returned an error (${res.status}).`);
    const text = await res.text();
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link isn't a calendar (.ics) link.");
    const from = new Date(Date.now() - 86400000);
    const to = new Date(Date.now() + DAYS_AHEAD * 86400000);
    const busy = busyFromIcs(text, from, to);
    await save(hostId, busy);
    return { ok: true, count: busy.length };
  } catch (e) {
    const error = e instanceof Error ? (e.name === "TimeoutError" ? "The calendar link didn't respond." : e.message) : "The calendar couldn't be read.";
    await db`update members set busy_error = ${error.slice(0, 300)} where id = ${hostId}`;
    return { ok: false, count: 0, error };
  }
}

async function save(hostId: string, busy: { start: Date; end: Date }[]) {
  await sql().begin(async (tx) => {
    await tx`delete from host_busy where host_id = ${hostId}`;
    for (let i = 0; i < busy.length; i += 500) {
      const chunk = busy.slice(i, i + 500).map((b) => ({ host_id: hostId, starts_at: b.start, ends_at: b.end }));
      await tx`insert into host_busy ${tx(chunk, "host_id", "starts_at", "ends_at")}`;
    }
    await tx`update members set busy_synced_at = now(), busy_error = null where id = ${hostId}`;
  });
}

export async function runCalendarSync() {
  try {
    // Labb team plus CPP members who linked a calendar in their portal.
    const hosts = await sql()<{ id: string }[]>`select id from members where status <> 'disabled'
      and ((role = 'admin' and (busy_ics_url is not null or (${graphOn()} and email ilike '%@labb.com' and exists (select 1 from meeting_hours h where h.member_id = members.id))))
        or (role = 'member' and cpp_status = 'active' and (busy_ics_url is not null or exists (select 1 from member_calendars c where c.member_id = members.id))))`;
    for (const h of hosts) await syncHostCalendar(h.id);
  } catch (e) {
    console.error("[calsync] failed", e);
  }
}

// Outlook appointments that overlap a time (with the 15 minute buffer), for the admin's warning.
export async function outlookConflicts(hostId: string, start: Date, end: Date) {
  return sql()<{ starts_at: Date; ends_at: Date }[]>`select starts_at, ends_at from host_busy where host_id = ${hostId}
    and starts_at < ${new Date(end.getTime() + 15 * 60000)} and ends_at > ${new Date(start.getTime() - 15 * 60000)} order by starts_at`.catch(() => []);
}
