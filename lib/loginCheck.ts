import { sql } from "@/lib/db";

// One-time read-only diagnostic (2026-12-21): who tried to sign in in the last 3 hours, and the admin accounts' state.
// Logs no passwords or hashes.
export async function runLoginCheck() {
  const db = sql();
  const key = "login_check_2026_12_21";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  try {
    const ev = await db<{ created_at: Date; event: string; detail: string | null; ip: string | null; username: string | null; email: string | null; role: string | null; status: string | null }[]>`
      select e.created_at, e.event, e.detail, e.ip, m.username, m.email, m.role, m.status
      from member_events e left join members m on m.id = e.member_id
      where e.event in ('login', 'login_failed', 'logout', 'password_reset', 'password_changed') and e.created_at > now() - interval '3 hours'
      order by e.created_at desc limit 60`;
    console.log(`[login check] ${ev.length} sign-in events in the last 3 hours`);
    for (const r of ev) console.log(`[login check] ${r.created_at.toISOString()} ${r.event} ${r.username || "-"} <${r.email || "-"}> role=${r.role} status=${r.status} ${r.detail || ""} ip=${r.ip || "-"}`);
    const admins = await db<{ username: string | null; email: string; role: string; status: string; has_pw: boolean; last_login_at: Date | null; updated_at: Date | null }[]>`
      select username, email, role, status, password_hash is not null as has_pw, last_login_at, updated_at from members where role = 'admin' order by last_login_at desc nulls last limit 20`;
    for (const a of admins) console.log(`[login check] admin ${a.username || "-"} <${a.email}> status=${a.status} password_set=${a.has_pw} last_login=${a.last_login_at?.toISOString() || "-"} updated=${a.updated_at?.toISOString() || "-"}`);
    await db`update site_settings set value = 'done', updated_at = now() where key = ${key}`;
  } catch (e) {
    console.error("[login check] failed", e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}
