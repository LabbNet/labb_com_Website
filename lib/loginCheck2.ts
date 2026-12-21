import { sql } from "@/lib/db";

// One-time read-only diagnostic (2026-12-21): John McLannen cannot sign in or reset his password.
// Logs account state, sign-in events, reset tokens and email delivery events. No passwords, hashes or tokens.
export async function runLoginCheck2() {
  const db = sql();
  const key = "login_check_mclannen2_2026_12_21";
  const [claim] = await db`update site_settings set value = 'running', updated_at = now() where key = ${key} and value = 'pending' returning key`;
  if (!claim) return;
  const L = "[mclannen check]";
  try {
    const pats = ["john%", "% john%", "jmc%", "j.mc%", "%mcl%", "%mac l%"];
    const ms = await db<{ id: string; username: string | null; email: string; name: string; clinic: string | null; role: string; status: string; has_pw: boolean; created_at: Date; last_login_at: Date | null; parent: string | null; parent_status: string | null; cpp_status: string | null; cpp_billing_status: string | null; cpp_terminated_at: Date | null; alts: string[] | null }[]>`
      select m.id, m.username, m.email, m.name, m.clinic, m.role, m.status, m.password_hash is not null as has_pw, m.created_at, m.last_login_at,
        p.name as parent, p.status as parent_status, m.cpp_status, m.cpp_billing_status, m.cpp_terminated_at,
        (select array_agg(e.email) from member_emails e where e.member_id = m.id) as alts
      from members m left join members p on p.id = m.parent_member_id
      where m.name ilike any(${pats}) or m.email ilike any(${pats}) or coalesce(m.username, '') ilike any(${pats})
        or exists (select 1 from member_emails e where e.member_id = m.id and e.email ilike any(${pats}))`;
    console.log(`${L} ${ms.length} matching accounts`);
    for (const m of ms) {
      console.log(`${L} account ${m.username || "-"} <${m.email}> name="${m.name}" clinic="${m.clinic || "-"}" role=${m.role} status=${m.status} password_set=${m.has_pw} created=${m.created_at.toISOString()} last_login=${m.last_login_at?.toISOString() || "-"} parent=${m.parent || "-"}(${m.parent_status || "-"}) cpp_status=${m.cpp_status || "-"} billing=${m.cpp_billing_status || "-"} terminated=${m.cpp_terminated_at?.toISOString() || "-"} alt_emails=${(m.alts || []).join(",") || "-"}`);
      const dup = await db<{ username: string | null; name: string; status: string; role: string }[]>`
        select username, name, status, role from members where id <> ${m.id} and (lower(email) = lower(${m.email}) or lower(username) = lower(${m.username || ""}))`;
      for (const d of dup) console.log(`${L}   SAME EMAIL/USERNAME on another account: ${d.username || "-"} "${d.name}" role=${d.role} status=${d.status}`);
      const ev = await db<{ created_at: Date; event: string; detail: string | null; ip: string | null }[]>`
        select created_at, event, detail, ip from member_events where member_id = ${m.id} and created_at > now() - interval '30 days' order by created_at desc limit 40`;
      for (const e of ev) console.log(`${L}   event ${e.created_at.toISOString()} ${e.event} ${e.detail || ""} ip=${e.ip || "-"}`);
      const tk = await db<{ purpose: string; created_at: Date; expires_at: Date; used_at: Date | null }[]>`
        select purpose, created_at, expires_at, used_at from member_tokens where member_id = ${m.id} and created_at > now() - interval '30 days' order by created_at desc limit 20`;
      for (const t of tk) console.log(`${L}   token ${t.purpose} created=${t.created_at.toISOString()} expires=${t.expires_at.toISOString()} used=${t.used_at?.toISOString() || "-"}`);
      const emails = [m.email, ...(m.alts || [])].map((x) => x.toLowerCase());
      const ee = await db<{ ts: Date; email: string; event: string; reason: string | null }[]>`
        select ts, email, event, reason from email_events where lower(email) = any(${emails}) and ts > now() - interval '30 days' order by ts desc limit 30`;
      for (const e of ee) console.log(`${L}   mail ${e.ts.toISOString()} ${e.email} ${e.event} ${e.reason || ""}`);
      const sp = await db<{ email: string; audience: string; reason: string | null }[]>`select email, audience, reason from email_suppressions where email = any(${emails})`;
      for (const s of sp) console.log(`${L}   suppression ${s.email} audience=${s.audience} reason=${s.reason || "-"}`);
    }
    const recent = await db<{ created_at: Date; event: string; detail: string | null; username: string | null; email: string; name: string; status: string }[]>`
      select e.created_at, e.event, e.detail, m.username, m.email, m.name, m.status from member_events e join members m on m.id = e.member_id
      where e.event in ('login_failed', 'reset_requested', 'password_reset', 'password_changed') and e.created_at > now() - interval '3 days' order by e.created_at desc limit 60`;
    console.log(`${L} ${recent.length} failed sign-ins or reset events in 3 days`);
    for (const r of recent) console.log(`${L} recent ${r.created_at.toISOString()} ${r.event} ${r.username || "-"} <${r.email}> "${r.name}" status=${r.status} ${r.detail || ""}`);
    await db`update site_settings set value = 'done', updated_at = now() where key = ${key}`;
  } catch (e) {
    console.error(`${L} failed`, e);
    await db`update site_settings set value = 'pending', updated_at = now() where key = ${key}`;
  }
}
