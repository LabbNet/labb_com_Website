import { currentMember } from "@/lib/auth";
import { sql } from "@/lib/db";

const csv = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// CSV of everyone in a sequence with what happened to their emails: sent, delivered, bounced (with SendGrid's reason),
// opened, clicked. ?sent=1 for only people who have been sent at least one email. Labb admins only.
export async function GET(req: Request) {
  const me = await currentMember();
  if (!me || me.role !== "admin") return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  const slug = (u.searchParams.get("slug") || "").slice(0, 60);
  const onlySent = u.searchParams.get("sent") === "1";
  const rows = await sql()<Record<string, unknown>[]>`
    select r.email, r.name, r.company, r.status, r.exit_reason, coalesce(r.start_at, r.created_at) as start_at,
      (select count(*) from sequence_sends s where s.run_id = r.id and s.status = 'sent')::int as sent,
      exists (select 1 from email_events e where e.sequence_run = r.id and e.event = 'delivered') as delivered,
      (select string_agg(distinct coalesce(e.reason, e.event), ' | ') from email_events e where e.sequence_run = r.id and e.event in ('bounce', 'dropped')) as bounce_reason,
      exists (select 1 from email_events e where e.sequence_run = r.id and e.event = 'open') as opened,
      exists (select 1 from email_events e where e.sequence_run = r.id and e.event = 'click') as clicked,
      exists (select 1 from email_events e where e.sequence_run = r.id and e.event = 'spamreport') as spam,
      exists (select 1 from email_suppressions x where x.email = lower(r.email) and x.audience = 'all') as do_not_send
    from sequence_runs r where r.sequence = ${slug}
      and (${!onlySent} or exists (select 1 from sequence_sends s where s.run_id = r.id and s.status = 'sent'))
    order by coalesce(r.start_at, r.created_at), r.id`;
  // ?test=100: a list-verification test file, half bounced and half delivered (opened and clicked count as delivered).
  const test = Math.min(1000, Math.max(0, Number(u.searchParams.get("test")) || 0));
  if (test) {
    const bad = rows.filter((r) => r.bounce_reason).slice(0, Math.ceil(test / 2));
    const good = rows.filter((r) => !r.bounce_reason && (r.delivered || r.opened || r.clicked)).slice(0, test - bad.length);
    const list = [...bad, ...good];
    const out = ["email,name,company,labb_result,bounce_reason", ...list.map((r) => [r.email, r.name, r.company, r.bounce_reason ? "bounced" : "delivered", r.bounce_reason].map(csv).join(","))].join("\n");
    return new Response(out, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug}-verification-test-${list.length}.csv"`, "cache-control": "no-store" } });
  }
  const head = ["email", "name", "company", "result", "bounce_reason", "delivered", "opened", "clicked", "spam_report", "emails_sent", "run_status", "exit_reason", "started"];
  const result = (r: Record<string, unknown>) => (r.bounce_reason ? "bounced" : r.spam ? "spam report" : r.clicked ? "clicked" : r.opened ? "opened" : r.delivered ? "delivered" : Number(r.sent) ? "sent, no report yet" : "not sent yet");
  const body = [head.join(","), ...rows.map((r) => [r.email, r.name, r.company, result(r), r.bounce_reason, r.delivered ? "yes" : "no", r.opened ? "yes" : "no", r.clicked ? "yes" : "no", r.spam ? "yes" : "no", r.sent, r.status, r.exit_reason, new Date(r.start_at as string).toISOString().slice(0, 10)].map(csv).join(","))].join("\n");
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug}-people${onlySent ? "-sent" : ""}.csv"`, "cache-control": "no-store" } });
}
