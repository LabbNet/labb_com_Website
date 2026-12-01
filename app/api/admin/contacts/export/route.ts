import { currentMember } from "@/lib/auth";
import { sql } from "@/lib/db";
import { ALL_LISTS, LIST_LABELS, sourceLabel, type ContactList } from "@/lib/contacts";

export const dynamic = "force-dynamic";

// CSV export of the contact lists, for cleaning in a spreadsheet. Exports the view the admin is on (a list,
// Pending, Not added, Do not send) with the same search and state filters, or every contact with view=all.
// Each row carries cleaning hints: Do not send, bounces, spam reports, engagement and likely bad addresses.

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  // Neutralize spreadsheet formulas and quote every cell.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const ROLE = /^(info|admin|office|contact|sales|support|hello|hr|billing|accounts?|noreply|no-reply|reception|frontdesk|team|mail|help|service|jobs|careers|marketing|dispatch|nationalaccounts)(\+[^@]*)?@/i;
const TEST = /(^|[^a-z])(test|testing|demo|sample|fake|example)([^a-z]|$)/i;
// Misspelled mail domains (gmial.com, fastestlab.com) and wrong endings on known ones (gmail.con, fastestlabs.co).
// gmail.net-style endings are flagged too: those domains don't take mail for these providers.
const TYPO = /@(gmial|gmai|gamil|gnail|gmal|gmaill|yaho|yahooo|yhoo|hotmial|hotmai|hotmal|outlok|outloo|fasestlabs|fastestlab|fastetslabs)\.[a-z.]+$|@(gmail|yahoo|hotmail|outlook|aol|icloud|fastestlabs)\.(co|con|cm|om|net)$/i;

const flags = (c: Row) => {
  const out: string[] = [];
  const e = (c.email || "").toLowerCase();
  if (!e) out.push("No email");
  else {
    if (!EMAIL.test(e) || e.startsWith("+") || e.includes("..")) out.push("Invalid format");
    if (TYPO.test(e)) out.push("Possible domain typo");
    if (ROLE.test(e)) out.push("Role address");
    if (/\+[^@]*@/.test(e)) out.push("Plus alias");
  }
  if (TEST.test(`${c.first_name || ""} ${c.last_name || ""} ${e.split("@")[0]}`)) out.push("Test or demo");
  if (/^\(?(555|222|000|111)\)?[\s.-]*\d{3}[\s.-]*\d{4}$/.test((c.phone || "").trim()) || /\(555\) 555-5555/.test(c.phone || "")) out.push("Placeholder phone");
  if (c.phone && c.phone.replace(/\D/g, "").length > 0 && c.phone.replace(/\D/g, "").length < 10) out.push("Short phone");
  if (c.dupe_name) out.push("Same name and company as another contact");
  if (c.bounces) out.push("Bounced");
  if (c.spam) out.push("Spam report");
  return out.join("; ");
};

type Row = {
  id: string; email: string | null; first_name: string | null; last_name: string | null; company: string | null; address: string | null;
  address2: string | null; city: string | null; state: string | null; zip: string | null; phone: string | null; source: string; batch: string | null;
  list: string | null; status: string; qt_hidden: boolean; created_at: Date; assigned_at: Date | null; dns: string | null; dns_since: Date | null;
  bounces: number; spam: number; sent: number; opens: number; clicks: number; last_open: Date | null; is_lead: boolean; dupe_name: boolean;
};

export async function GET(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return new Response("Not authorized", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const views = ["all", "pending", "ignored", "donotsend", ...ALL_LISTS];
  const view = views.includes(sp.get("view") || "") ? (sp.get("view") as string) : "all";
  const q = (sp.get("q") || "").trim().slice(0, 100).toLowerCase();
  const st = (sp.get("state") || "").trim().slice(0, 20).toUpperCase();
  const like = `%${q}%`;
  const db = sql();

  const filter = db`(${q} = '' or lower(coalesce(c.company, '')) like ${like} or lower(coalesce(c.email, '')) like ${like}
      or lower(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) like ${like})
    and (${st} = '' or upper(trim(coalesce(c.state, ''))) = ${st})`;
  const which =
    view === "all" ? db`true`
    : view === "pending" || view === "ignored" ? db`c.status = ${view}`
    : view === "donotsend" ? db`exists (select 1 from email_suppressions s where s.email = lower(c.email) and s.audience in ('all', 'newsletter'))`
    : db`c.status = 'assigned' and c.list = ${view}`;

  const rows = await db<Row[]>`
    with ev as (
      select lower(email) as email,
        count(*) filter (where event in ('bounce', 'dropped'))::int as bounces,
        count(*) filter (where event = 'spamreport')::int as spam,
        count(*) filter (where event = 'delivered')::int as sent,
        count(*) filter (where event = 'open')::int as opens,
        count(*) filter (where event = 'click')::int as clicks,
        max(ts) filter (where event = 'open') as last_open
      from email_events group by 1
    ), dns as (
      select email, string_agg(distinct case when reason = 'bounced' then 'Bounced' when added_by is not null then 'Added by admin' else 'Unsubscribed' end, ', ') as why,
        min(created_at) as since
      from email_suppressions group by email
    )
    select c.id::text, c.email, c.first_name, c.last_name, c.company, c.address, c.address2, c.city, c.state, c.zip, c.phone, c.source, c.batch,
      c.list, c.status, c.qt_hidden, c.created_at, c.assigned_at, dns.why as dns, dns.since as dns_since,
      coalesce(ev.bounces, 0) as bounces, coalesce(ev.spam, 0) as spam, coalesce(ev.sent, 0) as sent, coalesce(ev.opens, 0) as opens,
      coalesce(ev.clicks, 0) as clicks, ev.last_open,
      exists (select 1 from leads l where lower(l.email) = lower(c.email)) as is_lead,
      (c.first_name is not null and c.company is not null and count(*) over (partition by lower(c.first_name), lower(coalesce(c.last_name, '')), lower(c.company)) > 1) as dupe_name
    from contact_imports c
    left join ev on ev.email = lower(c.email)
    left join dns on dns.email = lower(c.email)
    where ${which} and ${filter}
    order by lower(coalesce(c.company, '')), lower(coalesce(c.email, ''))`;

  const head = ["ID", "Email", "First name", "Last name", "Company", "Address", "Address 2", "City", "State", "ZIP", "Phone",
    "List", "Status", "Source", "Batch", "Do not send", "Blocked since", "Cleanup flags", "Emails sent", "Opens", "Clicks", "Last opened",
    "Bounces", "Website lead", "Hidden from Quick Test", "Imported", "Put on list"];
  const lines = rows.map((c) => [
    c.id, c.email, c.first_name, c.last_name, c.company, c.address, c.address2, c.city, c.state, c.zip, c.phone,
    c.list ? LIST_LABELS[c.list as ContactList] ?? c.list : "", c.status === "assigned" ? "On list" : c.status === "ignored" ? "Not added" : "Pending",
    sourceLabel(c.source), c.batch, c.dns || "", c.dns_since, flags(c), c.sent, c.opens, c.clicks, c.last_open,
    c.bounces, c.is_lead ? "Yes" : "No", c.qt_hidden ? "Yes" : "No", c.created_at, c.assigned_at,
  ].map(cell).join(","));
  const csv = "﻿" + [head.map(cell).join(","), ...lines].join("\r\n");
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="labb-contacts-${view}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
