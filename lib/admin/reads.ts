import "server-only";
import { sql } from "@/lib/db";
import { isQuoteStatus, QUOTE_STATUSES, quoteStatusLabel, type QuoteItem } from "@/lib/quotes";
import { clampLimit } from "@/lib/admin/leads";
import { STAFF_ROLES } from "@/lib/admin/context";
import { listCourses as allCourses, type CourseStatus, type CourseType } from "@/lib/courses";
import { isPriceCategory, money, PRICE_CATEGORIES } from "@/lib/cppPricing";
import { mailProviders } from "@/lib/mail";
import { notifyAddresses } from "@/lib/leads";
import { getQtPricing } from "@/lib/qtPricing";
import { TS_STATUSES, tsStatusLabel, type BrochureItem } from "@/lib/tradeShows";
import * as an from "@/lib/analytics";

// Read-only admin data for the MCP tools: quotes, analytics, courses, learners, pricing, trade shows
// and settings.
// Every query lists its columns: nothing here can return a password hash, token or session version.

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isBigId = (v: unknown): v is string => typeof v === "string" && /^\d{1,18}$/.test(v);

/** Active CPP members a lead can be passed to (lib/leadQuery partnerOptions' filter and order), at most 200. */
export async function listPartners(limit?: number) {
  return sql()<{ id: string; name: string; clinic: string | null; email: string }[]>`
    select id, name, clinic, email from members where role = 'member' and status <> 'disabled' and cpp_status = 'active'
    order by lower(coalesce(clinic, name)), id
    limit ${clampLimit(limit, 200)}`;
}

export const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type QuoteSummary = {
  id: string;
  status: string;
  status_label: string;
  quoted_on: string;
  state: string | null;
  industry: string | null;
  total_cents: number;
  total: string;
  items: number;
  created_at: Date;
  member: { id: string; name: string; clinic: string | null };
  lead: { id: string; name: string; company: string | null };
};

export type QuoteSearch = { q?: string; status?: string; memberId?: string; limit?: number };

type QuoteRow = Omit<QuoteSummary, "member" | "lead" | "total" | "status_label"> & {
  member_id: string; member_name: string; member_clinic: string | null;
  lead_id: string; lead_name: string; lead_company: string | null;
};

/** Quotes newest first, as /admin/quotes lists them, without quotes owned by Labb staff accounts. Throws on an unknown status or a bad member id. */
export async function searchQuotes(s: QuoteSearch = {}): Promise<QuoteSummary[]> {
  const q = (s.q ?? "").trim().toLowerCase().slice(0, 80);
  const status = s.status ?? "";
  const memberId = s.memberId ?? "";
  if (status && !isQuoteStatus(status)) throw new Error(`status must be one of: ${QUOTE_STATUSES.map((x) => x.value).join(", ")}.`);
  if (memberId && !isUuid(memberId)) throw new Error("memberId must be a member id.");
  const like = `%${q}%`;
  const rows = await sql()<QuoteRow[]>`
    select q.id::text as id, q.status, to_char(q.quoted_on, 'YYYY-MM-DD') as quoted_on, q.state,
      coalesce(nullif(q.industry, ''), q.segment) as industry, q.total_cents, q.created_at,
      (select count(*)::int from member_quote_items i where i.quote_id = q.id) as items,
      m.id as member_id, m.name as member_name, m.clinic as member_clinic,
      l.id::text as lead_id, trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) as lead_name, l.company as lead_company
    from member_quotes q join members m on m.id = q.member_id join leads l on l.id = q.lead_id
    where m.role <> all(${STAFF_ROLES})
      and (${status} = '' or q.status = ${status})
      and (${memberId} = '' or q.member_id::text = ${memberId})
      and (${q} = '' or lower(m.name) like ${like} or lower(coalesce(m.clinic, '')) like ${like}
        or lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like ${like}
        or lower(coalesce(l.company, '')) like ${like} or lower(coalesce(q.state, '')) like ${like})
    order by q.created_at desc, q.id desc
    limit ${clampLimit(s.limit)}`;
  return rows.map(toSummary);
}

function toSummary(r: QuoteRow): QuoteSummary {
  const { member_id, member_name, member_clinic, lead_id, lead_name, lead_company, ...rest } = r;
  return {
    ...rest,
    status_label: quoteStatusLabel(r.status),
    total: dollars(r.total_cents),
    member: { id: member_id, name: member_name, clinic: member_clinic },
    lead: { id: lead_id, name: lead_name, company: lead_company },
  };
}

export type QuoteDetail = Omit<QuoteSummary, "items" | "member" | "lead"> & {
  segment: string | null;
  notes: string | null;
  member: { id: string; name: string; clinic: string | null; email: string };
  lead: { id: string; name: string; company: string | null; email: string };
  items: (Omit<QuoteItem, "monthly_volume"> & { monthly_volume: number | null; line_cents: number; unit_price: string; line_total: string })[];
};

/** One quote with its line items, totals in cents and dollars, and who it is for. Null when not found or owned by a staff account. */
export async function getQuote(id: string): Promise<QuoteDetail | null> {
  if (!isBigId(id)) return null;
  const db = sql();
  const [r] = await db<(QuoteRow & { segment: string | null; notes: string | null; member_email: string; lead_email: string })[]>`
    select q.id::text as id, q.status, to_char(q.quoted_on, 'YYYY-MM-DD') as quoted_on, q.state,
      coalesce(nullif(q.industry, ''), q.segment) as industry, q.segment, q.notes, q.total_cents, q.created_at, 0 as items,
      m.id as member_id, m.name as member_name, m.clinic as member_clinic, m.email as member_email,
      l.id::text as lead_id, trim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) as lead_name, l.company as lead_company,
      l.email as lead_email
    from member_quotes q join members m on m.id = q.member_id join leads l on l.id = q.lead_id
    where q.id = ${id} and m.role <> all(${STAFF_ROLES})`;
  if (!r) return null;
  const { segment, notes, member_email, lead_email, ...row } = r;
  const items = await db<QuoteItem[]>`
    select product_name, sku, category, unit, quantity, unit_price_cents, monthly_volume
    from member_quote_items where quote_id = ${id} order by id`;
  const { items: _n, member, lead, ...base } = toSummary(row);
  void _n;
  return {
    ...base,
    segment,
    notes,
    member: { ...member, email: member_email },
    lead: { ...lead, email: lead_email },
    items: items.map((i) => ({
      ...i,
      line_cents: i.unit_price_cents * i.quantity,
      unit_price: dollars(i.unit_price_cents),
      line_total: dollars(i.unit_price_cents * i.quantity),
    })),
  };
}

// ---- Analytics ----
// Wrappers over lib/analytics (the queries behind /admin/analytics), with the page's filters: range,
// staff (admins' own browsing) and traffic (prospects by default, as the page shows; customers; all).
// lib/analytics always leaves out reader accounts, the read area (/reads) and internal paths (/__*).
// Only aggregates and member names are returned, as the page shows them: no visitor or session ids, no IPs.

export type AnalyticsRange = "7" | "30" | "90" | "365";
export type AnalyticsTraffic = an.Traffic;
export type AnalyticsFilter = { range: AnalyticsRange; staff?: boolean; traffic?: AnalyticsTraffic };
export type SignedInFilter = { range: AnalyticsRange; traffic?: AnalyticsTraffic; limit?: number };
export const ANALYTICS_RANGES = Object.keys(an.RANGES) as AnalyticsRange[];
export const ANALYTICS_TRAFFIC = Object.keys(an.TRAFFIC) as AnalyticsTraffic[];
export const BREAKDOWNS = ["referrer", "device", "browser", "os", "utm_campaign", "utm_source"] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];

function filter(f: AnalyticsFilter, defTraffic: AnalyticsTraffic = "prospects"): { days: number; staff: boolean; traffic: AnalyticsTraffic } {
  if (!ANALYTICS_RANGES.includes(f.range)) throw new Error(`range must be one of: ${ANALYTICS_RANGES.join(", ")}.`);
  const traffic = f.traffic ?? defTraffic;
  if (!ANALYTICS_TRAFFIC.includes(traffic)) throw new Error(`traffic must be one of: ${ANALYTICS_TRAFFIC.join(", ")}.`);
  return { days: Number(f.range), staff: f.staff === true, traffic };
}

/** Page paths come from the public tracker; keep only the path, never a query string or fragment. */
const pathOnly = (p: string | null) => (p == null ? p : p.split(/[?#]/)[0]);

const pct = (now: number | null, before: number | null) =>
  now === null || before === null || before === 0 ? null : Math.round((1000 * (now - before)) / before) / 10;

/** Headline numbers for the range, the same numbers for the period before it, and the change in percent. */
export async function analyticsSummary(f: AnalyticsFilter) {
  const x = filter(f);
  const [current, previous, live, total] = await Promise.all([an.kpis(x), an.kpis(x, x.days), an.liveData(), an.totalRows()]);
  const keys = Object.keys(current) as (keyof an.Kpis)[];
  return {
    range: f.range,
    label: an.RANGES[f.range],
    staff_included: x.staff,
    traffic: x.traffic,
    traffic_label: an.TRAFFIC[x.traffic],
    current: { ...current, pages_per_visit: current.sessions ? Math.round((10 * current.views) / current.sessions) / 10 : 0 },
    previous,
    change_pct: Object.fromEntries(keys.map((k) => [k, pct(current[k], previous[k])])),
    live_visitors: live.last30,
    tracked_since: total.first,
    tracked_views: total.n,
  };
}

export async function analyticsDaily(f: AnalyticsFilter) {
  const x = filter(f);
  return { range: f.range, traffic: x.traffic, days: await an.daily(x) };
}

export async function analyticsTopPages(f: AnalyticsFilter & { limit?: number }) {
  const x = filter(f);
  const rows = await an.topPages(x, clampLimit(f.limit, 25));
  return { range: f.range, traffic: x.traffic, pages: rows.map((r) => ({ ...r, path: pathOnly(r.path) })) };
}

export async function analyticsEntryPages(f: AnalyticsFilter & { limit?: number }) {
  const x = filter(f);
  const rows = await an.entryPages(x, clampLimit(f.limit, 10));
  return { range: f.range, traffic: x.traffic, pages: rows.map((r) => ({ ...r, path: pathOnly(r.path) })) };
}

export async function analyticsBreakdown(f: AnalyticsFilter & { by: Breakdown; limit?: number }) {
  if (!(BREAKDOWNS as readonly string[]).includes(f.by)) throw new Error(`by must be one of: ${BREAKDOWNS.join(", ")}.`);
  const x = filter(f);
  return { range: f.range, traffic: x.traffic, by: f.by, rows: await an.breakdown(x, f.by, clampLimit(f.limit, 10)) };
}

/**
 * The page's live panel (lib/analytics liveData): visitors now (5 minutes), in the last 30 minutes and
 * today (US Eastern), the pages being viewed now and today's sources. Admins and readers are left out.
 * The panel's per-view "recent" list (region, device, referrer of single visits) is not returned.
 */
export async function analyticsLive() {
  const d = await an.liveData();
  return {
    now: d.now,
    last_30_minutes: d.last30,
    today: d.today,
    today_views: d.todayViews,
    yesterday_by_now: d.yesterdaySoFar,
    pages_now: d.pages.map((r) => ({ ...r, path: pathOnly(r.path) })),
    sources_today: d.sources,
    at: d.at,
  };
}

/**
 * Signed-in people in the range, as the page's "Signed-in activity" table lists them, never Labb admins or
 * readers (by their role now, not the role recorded with the view). Traffic defaults to all here: a
 * signed-in visit is a customer visit, so the page's default "prospects" would always be empty.
 */
export async function analyticsSignedIn(f: SignedInFilter) {
  const x = filter({ range: f.range, traffic: f.traffic }, "all");
  const limit = clampLimit(f.limit, 50);
  // lib/analytics is main's shared query; ask for enough extra rows to cover every staff account, then drop them.
  const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from members where role = any(${STAFF_ROLES})`;
  const all = await an.signedIn({ ...x, staff: false }, limit + n);
  const rows = all.filter((r) => !STAFF_ROLES.includes(r.role)).slice(0, limit);
  return {
    range: f.range,
    traffic: x.traffic,
    people: rows.map((r) => ({
      member_id: r.id,
      name: r.name,
      clinic: r.clinic,
      role: r.role,
      views: r.views,
      sessions: r.sessions,
      areas: r.areas || "Public pages",
      top_path: pathOnly(r.top_path),
      last_seen: r.last_seen,
    })),
  };
}

// ---- Courses and learners ----

export type CourseListItem = {
  slug: string; title: string; short: string; type: CourseType; status: CourseStatus; overview: string; forWho: string;
  priceCents: number | null; price: string | null; pages: number | null; sort: number; cppIncluded: boolean; cppDiscountPct: number;
  hasFile: boolean; forSale: boolean; chapters: number; updatedAt: Date;
};

/** Every course in the catalog (at most 200), in list order, with the fields course_update edits. */
export async function listCourses(): Promise<CourseListItem[]> {
  return (await allCourses()).slice(0, 200).map((c) => ({
    slug: c.slug, title: c.title, short: c.short, type: c.type, status: c.status, overview: c.overview, forWho: c.forWho,
    priceCents: c.priceCents, price: c.priceCents === null ? null : money(c.priceCents), pages: c.pages, sort: c.sort,
    cppIncluded: c.cppIncluded, cppDiscountPct: c.cppDiscountPct, hasFile: c.hasFile, forSale: c.forSale, chapters: c.chapters, updatedAt: c.updatedAt,
  }));
}

export type LearnerRow = {
  id: string; course: string; source: string; chapters_done: number; started_at: Date | null; completed_at: Date | null; cert_id: string | null;
  created_at: Date; amount_cents: number | null; member: { id: string; name: string; email: string; clinic: string | null; role: string; status: string };
};

/** Course enrollments newest first, as /admin/learners lists them, without Labb admin and reader accounts. At most 200. */
export async function listLearners(s: { course?: string; q?: string; limit?: number } = {}): Promise<LearnerRow[]> {
  const course = (s.course ?? "").trim();
  const q = (s.q ?? "").trim().toLowerCase().slice(0, 80);
  const like = `%${q}%`;
  const rows = await sql()<(Omit<LearnerRow, "member"> & { member_id: string; name: string; email: string; clinic: string | null; role: string; status: string })[]>`
    select e.id::text as id, e.course, e.source, e.chapters_done, e.started_at, e.completed_at, e.cert_id, e.created_at, e.amount_cents,
      m.id as member_id, m.name, m.email, m.clinic, m.role, m.status
    from course_enrollments e join members m on m.id = e.member_id
    where m.role <> all(${STAFF_ROLES})
      and (${course} = '' or e.course = ${course})
      and (${q} = '' or lower(m.name) like ${like} or lower(m.email) like ${like} or lower(coalesce(m.clinic, '')) like ${like})
    order by e.created_at desc, e.id desc
    limit ${clampLimit(s.limit)}`;
  return rows.map(({ member_id, name, email, clinic, role, status, ...r }) => ({ ...r, member: { id: member_id, name, email, clinic, role, status } }));
}

// ---- CPP price list ----

/** CPP price items by category and list order, with cents and dollars. Throws on an unknown category. */
export async function listPriceItems(category?: string) {
  const cat = category ?? "";
  if (cat && !isPriceCategory(cat)) throw new Error(`category must be one of: ${PRICE_CATEGORIES.map((c) => c.value).join(", ")}.`);
  const rows = await sql()<{
    id: string; category: string; name: string; sku: string | null; description: string | null; unit: string | null;
    sl1Cents: number | null; sl1MsrpCents: number | null; sl3Cents: number | null; sl3MsrpCents: number | null; onlineCents: number | null;
    productPath: string | null; notes: string | null; sort: number; active: boolean; updated_at: Date;
  }[]>`
    select id::text as id, category, name, sku, description, unit, sl1_cents as "sl1Cents", sl1_msrp_cents as "sl1MsrpCents",
      sl3_cents as "sl3Cents", sl3_msrp_cents as "sl3MsrpCents", online_cents as "onlineCents", product_path as "productPath",
      notes, sort, active, updated_at
    from cpp_price_items where (${cat} = '' or category = ${cat})
    order by category, sort, lower(name), id
    limit 200`;
  return rows;
}

// ---- Trade shows ----

export const TRADE_SHOW_FILTERS = ["open", "all", ...TS_STATUSES.map((s) => s.value)] as const;

export type TradeShowRow = {
  id: string; status: string; status_label: string; admin_note: string | null; show_name: string; show_city: string; show_state: string;
  venue: string | null; show_url: string | null; start_date: string; end_date: string | null; need_by: string | null;
  brochures: number; brochure_items: BrochureItem[]; banner_stands: boolean; other_items: string | null; notes: string | null;
  ship_to: { name: string | null; line1: string | null; line2: string | null; city: string | null; state: string | null; zip: string | null };
  created_at: Date; prior_requests: number;
  member: { id: string; name: string; clinic: string | null; email: string };
};

/** Trade show requests by show date, as /admin/trade-shows lists them ("open" = requested or approved), without staff-owned requests. At most 200. */
export async function listTradeShows(s: { status?: string } = {}): Promise<TradeShowRow[]> {
  const f = s.status ?? "open";
  if (!(TRADE_SHOW_FILTERS as readonly string[]).includes(f)) throw new Error(`status must be one of: ${TRADE_SHOW_FILTERS.join(", ")}.`);
  type Row = Omit<TradeShowRow, "ship_to" | "member" | "status_label"> & {
    ship_name: string | null; ship_line1: string | null; ship_line2: string | null; ship_city: string | null; ship_state: string | null; ship_zip: string | null;
    member_id: string; name: string; clinic: string | null; email: string;
  };
  const rows = await sql()<Row[]>`
    select t.id::text as id, t.status, t.admin_note, t.show_name, t.show_city, t.show_state, t.venue, t.show_url,
      to_char(t.start_date, 'YYYY-MM-DD') as start_date, to_char(t.end_date, 'YYYY-MM-DD') as end_date, to_char(t.need_by, 'YYYY-MM-DD') as need_by,
      t.brochures, t.brochure_items, t.banner_stands, t.other_items, t.notes,
      t.ship_name, t.ship_line1, t.ship_line2, t.ship_city, t.ship_state, t.ship_zip, t.created_at,
      (select count(*)::int from trade_show_requests x where x.member_id = t.member_id and x.status <> 'declined' and x.id <> t.id) as prior_requests,
      m.id as member_id, m.name, m.clinic, m.email
    from trade_show_requests t join members m on m.id = t.member_id
    where m.role <> all(${STAFF_ROLES})
      and (${f} = 'all' or (${f} = 'open' and t.status in ('requested', 'approved')) or t.status = ${f})
    order by t.start_date asc, t.id desc
    limit 200`;
  return rows.map(({ ship_name, ship_line1, ship_line2, ship_city, ship_state, ship_zip, member_id, name, clinic, email, ...r }) => ({
    ...r,
    status_label: tsStatusLabel(r.status),
    ship_to: { name: ship_name, line1: ship_line1, line2: ship_line2, city: ship_city, state: ship_state, zip: ship_zip },
    member: { id: member_id, name, clinic, email },
  }));
}

/** A trade show request's current note, so a status change that leaves the note out keeps it. Undefined when not found or staff-owned. */
export async function tradeShowNote(id: string): Promise<string | null | undefined> {
  if (!isBigId(id)) return undefined;
  const [r] = await sql()<{ admin_note: string | null }[]>`
    select t.admin_note from trade_show_requests t join members m on m.id = t.member_id where t.id = ${id} and m.role <> all(${STAFF_ROLES})`;
  return r ? r.admin_note : undefined;
}

// ---- Settings ----

/**
 * What /admin/settings shows: who gets new-lead emails, Quick Test prices, and which mail providers are
 * set up. Providers are listed by name only; no key, password or address from the environment.
 */
export async function getSettings() {
  const [notify, qt] = await Promise.all([notifyAddresses(), getQtPricing()]);
  const { kitCents, ...prices } = qt;
  return {
    lead_notify_emails: notify,
    quick_test_pricing: {
      ...prices,
      formatted: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, money(v)])),
      kit_online_cents: kitCents,
    },
    mail_providers: mailProviders(),
    email_set_up: mailProviders().length > 0,
  };
}
