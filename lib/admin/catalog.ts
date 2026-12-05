import "server-only";
import { EMAIL_RE } from "@/lib/auth";
import { sql } from "@/lib/db";
import { COURSE_FILES, COURSE_TYPES, getCourse, grantCourse, type CourseStatus, type CourseType } from "@/lib/courses";
import { isPriceCategory, isProductPath, money, PRICE_CATEGORIES, PRICE_FIELDS } from "@/lib/cppPricing";
import { DEFAULT_NOTIFY } from "@/lib/leads";
import { mailProviders } from "@/lib/mail";
import { QT_DEFAULT_PRICING, type QtPricing } from "@/lib/quickTest";
import { isTsStatus, tsStatusLabel } from "@/lib/tradeShows";
import { audit, fail, ok, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import { NO_MAIL } from "@/lib/admin/members";
import type { Executor } from "@/lib/pending";

// Catalog and settings writes shared by the web admin (app/api/admin/{courses,learners,pricing,
// trade-shows,settings}) and the MCP tools. Every write adds one admin_events row. Validation and
// success messages are the strings the web flashes. The settings test email stays in the web route.
//
// Text from the web is stored exactly as the form helper produced it (trimmed, then cut). Text from
// Claude is trimmed here, and over-long values are refused rather than cut.

export const COURSE_NOT_FOUND = "Course not found.";
export const PRICE_ITEM_NOT_FOUND = "Price item not found.";
export const TRADE_SHOW_NOT_FOUND = "Trade show request not found.";
const ALREADY_SET = "Already set; nothing to change.";

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

const text = (ctx: AdminCtx, v: string) => (ctx.channel === "web" ? v : v.trim());
const optText = (ctx: AdminCtx, v: string | null | undefined) => (v == null ? null : text(ctx, v) || null);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const MAX_CENTS = 2_000_000_000; // inside a Postgres integer
const dollars = (c: number | null) => (c === null ? "none" : money(c));
const tooLong = (label: string, max: number) => `${label} can be at most ${max} characters.`;

// ---- Courses ----

/** The fields an admin edits on a course, as typed values. The web passes NaN for a number it couldn't read. */
export type CourseEdit = {
  title: string;
  short: string;
  type: CourseType;
  status: CourseStatus;
  overview: string;
  forWho: string;
  priceCents: number | null;
  pages: number | null;
  sort: number;
  cppIncluded: boolean;
  cppDiscountPct: number;
};

type CourseRow = {
  slug: string; title: string; short: string; type: CourseType; status: CourseStatus; overview: string; for_who: string;
  price_cents: number | null; pages: number | null; sort: number; cpp_included: boolean; cpp_discount_pct: number;
};

const toEdit = (r: CourseRow): CourseEdit => ({
  title: r.title, short: r.short, type: r.type, status: r.status, overview: r.overview, forWho: r.for_who, priceCents: r.price_cents,
  pages: r.pages, sort: r.sort, cppIncluded: r.cpp_included, cppDiscountPct: r.cpp_discount_pct ?? 0,
});

const COURSE_KEYS = ["title", "short", "type", "status", "overview", "forWho", "priceCents", "pages", "sort", "cppIncluded", "cppDiscountPct"] as const;

/** Why the edit can't be saved, in the web form's order, or null. */
function courseError(slug: string, e: CourseEdit): string | null {
  const price = e.priceCents;
  const pages = e.pages;
  if (!e.title || !e.short) return "Enter a course name and a short name.";
  if (!Object.hasOwn(COURSE_TYPES, e.type)) return "Choose a course type.";
  if (!["live", "coming", "draft"].includes(e.status)) return "Choose a status.";
  if (price !== null && !isInt(price, 0, MAX_CENTS)) return "Enter the price as a number, for example 199 or 199.00.";
  if (pages !== null && !isInt(pages, 1, 99999)) return "Enter pages as a whole number, or leave it blank.";
  if (!isInt(e.cppDiscountPct, 0, 100)) return "Enter the CPP discount as a whole percent from 0 to 100.";
  if (!isInt(e.sort, -99999, 99999)) return "Enter the list order as a whole number.";
  if (e.status === "live" && !COURSE_FILES[slug]) return "This course has no course file on the site yet, so it can't go live. Use Coming soon.";
  if (e.status === "live" && price === null) return "Set a price before making the course live.";
  if (!e.overview) return "Enter a short overview.";
  // The web form cuts these already; only other callers can reach them.
  if (e.title.length > 160) return tooLong("The course name", 160);
  if (e.short.length > 80) return tooLong("The short name", 80);
  if (e.overview.length > 600) return tooLong("The overview", 600);
  if (e.forWho.length > 200) return tooLong("Who it's for", 200);
  return null;
}

/** "status coming → live, price $199.00 → $249.00, title" (fixed order), or "no changes". */
function courseChanges(from: CourseEdit, to: CourseEdit): string {
  const out: string[] = [];
  if (from.status !== to.status) out.push(`status ${from.status} → ${to.status}`);
  if (from.priceCents !== to.priceCents) out.push(`price ${dollars(from.priceCents)} → ${dollars(to.priceCents)}`);
  for (const k of COURSE_KEYS) if (k !== "status" && k !== "priceCents" && from[k] !== to[k]) out.push(k);
  return out.length ? out.join(", ") : "no changes";
}

/**
 * Saves a course's catalog listing. Fields left out keep their current values (the web sends all of
 * them). `expect` (the approval executor) refuses unless the course still has the status and price
 * the approval was based on. `instant` (the MCP tool's no-approval path) refuses any edit that would
 * change the status or price, judged against the locked row. The row is locked, checked and saved in
 * one transaction.
 */
export async function updateCourse(
  ctx: AdminCtx,
  slug: string,
  i: Partial<CourseEdit>,
  opts: { expect?: { status: string; priceCents: number | null }; instant?: boolean } = {},
): Promise<Result> {
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,60}$/.test(slug)) return fail(COURSE_NOT_FOUND);
  return begin(async (tx) => {
    const [cur] = await tx<CourseRow[]>`
      select slug, title, short, type, status, overview, for_who, price_cents, pages, sort, cpp_included, cpp_discount_pct
      from courses where slug = ${slug} for update`;
    if (!cur) return fail(COURSE_NOT_FOUND);
    if (opts.expect && (opts.expect.status !== cur.status || opts.expect.priceCents !== cur.price_cents)) {
      return fail(`${cur.short}'s status or price changed since this was proposed (now ${cur.status}, ${dollars(cur.price_cents)}). Ask Claude to propose it again.`);
    }
    const from = toEdit(cur);
    const e: CourseEdit = { ...from };
    for (const k of COURSE_KEYS) if (i[k] !== undefined) (e as Record<string, unknown>)[k] = i[k];
    for (const k of ["title", "short", "overview", "forWho"] as const) e[k] = text(ctx, String(e[k]));
    if (opts.instant && (e.status !== from.status || e.priceCents !== from.priceCents)) {
      return fail("This changes the course's status or price, so it needs approval.");
    }
    const err = courseError(cur.slug, e);
    if (err) return fail(`${cur.short}: ${err}`);
    await tx`update courses set title = ${e.title}, short = ${e.short}, type = ${e.type}, status = ${e.status}, overview = ${e.overview},
      for_who = ${e.forWho}, price_cents = ${e.priceCents}, pages = ${e.pages}, sort = ${e.sort}, cpp_included = ${e.cppIncluded},
      cpp_discount_pct = ${e.cppDiscountPct}, updated_by = ${ctx.actor.id}, updated_at = now() where slug = ${cur.slug}`;
    await audit(ctx, "course", cur.slug, "updated", courseChanges(from, e), tx);
    const label = e.status === "live" ? "live and for sale" : e.status === "coming" ? "listed as coming soon" : "a hidden draft";
    return ok(`Saved ${e.short}. It is ${label}.`);
  });
}

// ---- Learners ----

const badLearner = (email: string) => `Enter a name and a valid email (received "${email || "blank"}").`;

/**
 * Enrolls someone in a course (creating a learner account when the email is new) and emails them.
 * With no mail the result carries `setupLink` for a new or not-yet-set-up account (the web shows it
 * once); the MCP executor never passes it on. `strict` (the executor) also requires mail, a course
 * with a file, an account that isn't disabled, and someone not already enrolled.
 *
 * grantCourse runs its own queries and sends the email, so it isn't inside a transaction here; the
 * strict checks run right before it.
 */
export async function enrollLearner(
  ctx: AdminCtx,
  i: { course: string; name: string; email: string },
  opts: { strict?: boolean } = {},
): Promise<Result<{ memberId: string; emailed: boolean; invited: boolean; setupLink?: string }>> {
  const name = text(ctx, String(i.name ?? ""));
  const email = text(ctx, String(i.email ?? "")).toLowerCase();
  const c = await getCourse(String(i.course ?? ""));
  if (opts.strict) {
    if (!mailProviders().length) return fail(NO_MAIL);
    if (!c) return fail(COURSE_NOT_FOUND);
    if (!c.hasFile) return fail(`The ${c.title} has no course file on the site yet, so no one can be enrolled.`);
  }
  if (!c || !c.hasFile || !name || !EMAIL_RE.test(email)) return fail(badLearner(email));
  if (opts.strict) {
    const [m] = await sql()<{ name: string; status: string; enrolled: boolean }[]>`
      select name, status, exists (select 1 from course_enrollments e where e.member_id = members.id and e.course = ${c.slug}) as enrolled
      from members where lower(email) = ${email} limit 1`;
    if (m?.status === "disabled") return fail(`${m.name}'s account is disabled. Enable them first.`);
    if (m?.enrolled) return fail(`${m.name} is already enrolled in the ${c.title}.`);
  }
  const r = await grantCourse({ email, name, course: c, source: "admin", by: ctx.actor.id });
  const [m] = await sql()<{ id: string }[]>`select id from members where lower(email) = ${email.trim().toLowerCase()} limit 1`;
  const how = r.invited ? `${r.created ? "new account" : "invited account"}, ${r.sent ? "emailed" : "link only"}` : `existing account, ${r.sent ? "emailed" : "not emailed"}`;
  await audit(ctx, "learner", m.id, "enrolled", `${c.slug}: ${how}`);
  const message = r.invited
    ? r.sent ? `Enrolled ${name} in the ${c.title} and emailed a setup link to ${email}.` : `Enrolled ${name}. Email isn't working, so send them this setup link (expires in 7 days):`
    : r.sent ? `Enrolled ${name}. They already have an account and were emailed.` : `Enrolled ${name}. They already have an account; let them know it's under My courses.`;
  const data = { memberId: m.id, emailed: r.sent, invited: r.invited };
  return ok(message, r.invited && !r.sent && r.link ? { ...data, setupLink: r.link } : data);
}

// ---- CPP price items ----

export type PriceItemInput = {
  category: string;
  name: string;
  sku: string | null;
  description: string | null;
  unit: string | null;
  sl1Cents: number | null;
  sl1MsrpCents: number | null;
  sl3Cents: number | null;
  sl3MsrpCents: number | null;
  onlineCents: number | null;
  productPath: string | null;
  notes: string | null;
  sort: number;
  active: boolean;
};

type PriceRow = {
  id: string; category: string; name: string; sku: string | null; description: string | null; unit: string | null;
  sl1_cents: number | null; sl1_msrp_cents: number | null; sl3_cents: number | null; sl3_msrp_cents: number | null; online_cents: number | null;
  product_path: string | null; notes: string | null; sort: number; active: boolean;
};

const PRICE_KEYS = ["sl1Cents", "sl1MsrpCents", "sl3Cents", "sl3MsrpCents", "onlineCents"] as const;
const PRICE_LABELS: Record<(typeof PRICE_KEYS)[number], string> = Object.fromEntries(
  PRICE_KEYS.map((k, n) => [k, PRICE_FIELDS[n].label]),
) as Record<(typeof PRICE_KEYS)[number], string>;
const ITEM_KEYS = ["category", "name", "sku", "description", "unit", ...PRICE_KEYS, "productPath", "notes", "sort", "active"] as const;

const fromPriceRow = (r: PriceRow): PriceItemInput => ({
  category: r.category, name: r.name, sku: r.sku, description: r.description, unit: r.unit, sl1Cents: r.sl1_cents, sl1MsrpCents: r.sl1_msrp_cents,
  sl3Cents: r.sl3_cents, sl3MsrpCents: r.sl3_msrp_cents, onlineCents: r.online_cents, productPath: r.product_path, notes: r.notes, sort: r.sort, active: r.active,
});

const PRICE_DEFAULTS: Omit<PriceItemInput, "category" | "name"> = {
  sku: null, description: null, unit: null, sl1Cents: null, sl1MsrpCents: null, sl3Cents: null, sl3MsrpCents: null, onlineCents: null,
  productPath: null, notes: null, sort: 100, active: true,
};

const categoryLabel = (v: string) => PRICE_CATEGORIES.find((c) => c.value === v)?.label ?? v;

/** Why the item can't be saved, in the web form's order, or null. */
function priceItemError(v: PriceItemInput): string | null {
  if (!isPriceCategory(v.category) || !v.name) return "Choose a category and enter a product name.";
  if (PRICE_KEYS.some((k) => v[k] !== null && !isInt(v[k], 0, MAX_CENTS))) return "Enter prices as numbers, for example 12.50.";
  // The web form drops an unknown page, cuts these, and reads sort as a number; only other callers reach them.
  if (v.productPath !== null && !isProductPath(v.productPath)) return "Choose a product page from the list, or none.";
  if (!isInt(v.sort, -99999, 99999)) return "Enter the sort order as a whole number.";
  if (v.name.length > 160) return tooLong("The product name", 160);
  if ((v.sku ?? "").length > 60) return tooLong("The SKU", 60);
  if ((v.description ?? "").length > 600) return tooLong("The description", 600);
  if ((v.unit ?? "").length > 60) return tooLong("The unit", 60);
  if ((v.notes ?? "").length > 300) return tooLong("The notes", 300);
  return null;
}

function normalizeItem(ctx: AdminCtx, v: PriceItemInput): PriceItemInput {
  return {
    ...v,
    name: text(ctx, String(v.name ?? "")),
    sku: optText(ctx, v.sku),
    description: optText(ctx, v.description),
    unit: optText(ctx, v.unit),
    notes: optText(ctx, v.notes),
    productPath: optText(ctx, v.productPath),
  };
}

const showPrice = (k: (typeof PRICE_KEYS)[number], v: number | null) => `${PRICE_LABELS[k]} ${dollars(v)}`;

/** Changed fields between two versions of an item, fixed order. */
function itemChanges(from: PriceItemInput, to: PriceItemInput): string[] {
  const out: string[] = [];
  for (const k of ITEM_KEYS) {
    if (from[k] === to[k]) continue;
    if ((PRICE_KEYS as readonly string[]).includes(k)) {
      const p = k as (typeof PRICE_KEYS)[number];
      out.push(`${PRICE_LABELS[p]} ${dollars(from[p])} → ${dollars(to[p])}`);
    } else out.push(`${k} ${JSON.stringify(from[k])} → ${JSON.stringify(to[k])}`);
  }
  return out;
}

/**
 * Adds a CPP price item, or saves one by id. Fields left out of an update keep their current values
 * (the web sends all of them). Like the web, an update whose id matches nothing reports "Saved" and
 * writes nothing; `strict` (the executor) fails instead, and also fails when nothing would change.
 */
export async function savePriceItem(
  ctx: AdminCtx,
  i: Partial<PriceItemInput> & { id?: string },
  opts: { strict?: boolean } = {},
): Promise<Result<{ id: string | null }>> {
  if (i.id === undefined) {
    const v = normalizeItem(ctx, { ...PRICE_DEFAULTS, category: "", name: "", ...defined(i) });
    const err = priceItemError(v);
    if (err) return fail(err);
    return begin(async (tx) => {
      const [r] = await tx<{ id: string }[]>`
        insert into cpp_price_items (category, name, sku, description, unit, sl1_cents, sl1_msrp_cents, sl3_cents, sl3_msrp_cents, online_cents, product_path, notes, sort, active, updated_by)
        values (${v.category}, ${v.name}, ${v.sku}, ${v.description}, ${v.unit}, ${v.sl1Cents}, ${v.sl1MsrpCents}, ${v.sl3Cents}, ${v.sl3MsrpCents}, ${v.onlineCents},
          ${v.productPath}, ${v.notes}, ${v.sort}, ${v.active}, ${ctx.actor.id})
        returning id`;
      await audit(ctx, "price_item", r.id, "created", v.name, tx);
      return ok(`Added ${v.name}.`, { id: r.id });
    });
  }
  const id = String(i.id);
  if (!/^\d{1,18}$/.test(id)) return fail(PRICE_ITEM_NOT_FOUND);
  return begin(async (tx) => {
    const [cur] = await tx<PriceRow[]>`select * from cpp_price_items where id = ${id} for update`;
    // The web reports "Saved" even when the id matches nothing; checked after validation, as there.
    const v = normalizeItem(ctx, { ...(cur ? fromPriceRow(cur) : { ...PRICE_DEFAULTS, category: "", name: "" }), ...defined(i) });
    if (!cur && opts.strict) return fail(PRICE_ITEM_NOT_FOUND);
    const err = priceItemError(v);
    if (err) return fail(err);
    if (!cur) return ok(`Saved ${v.name}.`, { id: null });
    if (opts.strict && !itemChanges(fromPriceRow(cur), v).length) return fail(ALREADY_SET);
    await tx`
      update cpp_price_items set category = ${v.category}, name = ${v.name}, sku = ${v.sku}, description = ${v.description}, unit = ${v.unit},
        sl1_cents = ${v.sl1Cents}, sl1_msrp_cents = ${v.sl1MsrpCents}, sl3_cents = ${v.sl3Cents}, sl3_msrp_cents = ${v.sl3MsrpCents}, online_cents = ${v.onlineCents},
        product_path = ${v.productPath}, notes = ${v.notes}, sort = ${v.sort}, active = ${v.active}, updated_at = now(), updated_by = ${ctx.actor.id}
      where id = ${cur.id}`;
    await audit(ctx, "price_item", cur.id, "saved", v.name, tx);
    return ok(`Saved ${v.name}.`, { id: cur.id });
  });
}

function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== "id")) as Partial<T>;
}

/** Deletes a CPP price item by id. */
export async function deletePriceItem(ctx: AdminCtx, id: string): Promise<Result> {
  if (typeof id !== "string" || !/^\d{1,18}$/.test(id)) return fail(PRICE_ITEM_NOT_FOUND);
  return begin(async (tx) => {
    const [r] = await tx<{ id: string; name: string }[]>`delete from cpp_price_items where id = ${id} returning id, name`;
    if (!r) return fail(PRICE_ITEM_NOT_FOUND);
    await audit(ctx, "price_item", r.id, "deleted", r.name, tx);
    return ok(`Deleted ${r.name}.`);
  });
}

// ---- Trade shows ----

/** Sets a trade show request's status and the note the member sees (null clears it). */
export async function setTradeShowStatus(ctx: AdminCtx, id: string, status: string, note: string | null): Promise<Result> {
  if (typeof id !== "string" || !/^\d{1,18}$/.test(id)) return fail(TRADE_SHOW_NOT_FOUND);
  if (!isTsStatus(status)) return fail("Choose a status: requested, approved, shipped or declined.");
  const n = optText(ctx, note);
  if ((n ?? "").length > 500) return fail(tooLong("The note", 500));
  return begin(async (tx) => {
    const [r] = await tx<{ id: string; show_name: string }[]>`
      update trade_show_requests set status = ${status}, admin_note = ${n}, updated_at = now() where id = ${id} returning id, show_name`;
    if (!r) return fail(TRADE_SHOW_NOT_FOUND);
    await audit(ctx, "trade_show", r.id, "status", status, tx);
    return ok(`${r.show_name}: ${tsStatusLabel(status)}.`);
  });
}

// ---- Settings ----

async function upsertSetting(tx: Db, ctx: AdminCtx, key: string, value: string) {
  await tx`insert into site_settings (key, value, updated_by) values (${key}, ${value}, ${ctx.actor.id})
    on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`;
}

/** The notify list as saved, or the fallback lib/leads notifyAddresses uses when nothing is saved. */
async function currentNotify(db: Db, lock: boolean): Promise<string> {
  const [row] = lock
    ? await db<{ value: string }[]>`select value from site_settings where key = 'lead_notify_emails' for update`
    : await db<{ value: string }[]>`select value from site_settings where key = 'lead_notify_emails'`;
  const raw = row?.value || process.env.LEAD_TO_EMAIL || DEFAULT_NOTIFY;
  return raw.split(",").map((s) => s.trim()).filter(Boolean).join(", ");
}

/**
 * Who gets new-lead emails. Addresses are trimmed and lowercased; the saved list drops duplicates.
 * `strict` (the executor) fails when the saved list already matches.
 */
export async function setNotifyEmails(ctx: AdminCtx, emails: string[], opts: { strict?: boolean } = {}): Promise<Result> {
  const list = (Array.isArray(emails) ? emails : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const bad = list.filter((e) => !EMAIL_RE.test(e));
  if (!list.length || bad.length) return fail(bad.length ? `Not a valid email: ${bad.join(", ")}` : "Enter at least one email address.");
  const value = [...new Set(list)].join(", ");
  return begin(async (tx) => {
    if (opts.strict && (await currentNotify(tx, true)) === value) return fail(ALREADY_SET);
    await upsertSetting(tx, ctx, "lead_notify_emails", value);
    await audit(ctx, "settings", "lead_notify_emails", "saved", value, tx);
    return ok(`New leads will be emailed to ${list.join(", ")}.`);
  });
}

export type QtPrices = Omit<QtPricing, "kitCents">;
const QT_KEYS = ["shippingCents", "shipping2DayCents", "shippingGroundCents", "proctorNonObservedCents", "proctorObservedCents"] as const;
const QT_LABELS: Record<(typeof QT_KEYS)[number], string> = {
  shippingCents: "overnight shipping",
  shipping2DayCents: "2-day shipping",
  shippingGroundCents: "ground shipping",
  proctorNonObservedCents: "proctor, non-observed",
  proctorObservedCents: "proctor, observed",
};
const QT_AUDIT: Record<(typeof QT_KEYS)[number], string> = {
  shippingCents: "shipping",
  shipping2DayCents: "2-day",
  shippingGroundCents: "ground",
  proctorNonObservedCents: "proctor non-observed",
  proctorObservedCents: "proctor observed",
};

/** Saved Quick Test prices over the defaults, read the way lib/qtPricing does. */
async function currentQt(db: Db, lock: boolean): Promise<QtPrices> {
  const [row] = lock
    ? await db<{ value: string }[]>`select value from site_settings where key = 'quick_test_pricing' for update`
    : await db<{ value: string }[]>`select value from site_settings where key = 'quick_test_pricing'`;
  const out = Object.fromEntries(QT_KEYS.map((k) => [k, QT_DEFAULT_PRICING[k]])) as QtPrices;
  if (!row?.value) return out;
  try {
    const saved = JSON.parse(row.value) as Partial<QtPrices>;
    for (const k of QT_KEYS) {
      const v = Number(saved[k]);
      if (Number.isFinite(v) && v >= 0) out[k] = Math.round(v);
    }
  } catch {
    // An unreadable value falls back to the defaults, as lib/qtPricing does.
  }
  return out;
}

/** Quick Test shipping and proctor prices, in cents. `strict` (the executor) fails when they already match. */
export async function setQtPricing(ctx: AdminCtx, p: QtPrices, opts: { strict?: boolean } = {}): Promise<Result> {
  if (QT_KEYS.some((k) => typeof p?.[k] !== "number" || !Number.isFinite(p[k]) || p[k] < 0)) {
    return fail("Check the prices: every field needs a number of 0 or more.");
  }
  // Same key order as the web has always saved.
  const v = Object.fromEntries(QT_KEYS.map((k) => [k, p[k]])) as QtPrices;
  return begin(async (tx) => {
    if (opts.strict) {
      const now = await currentQt(tx, true);
      if (QT_KEYS.every((k) => now[k] === v[k])) return fail(ALREADY_SET);
    }
    await upsertSetting(tx, ctx, "quick_test_pricing", JSON.stringify(v));
    await audit(ctx, "settings", "quick_test_pricing", "saved", QT_KEYS.map((k) => `${QT_AUDIT[k]} ${v[k]}`).join(", "), tx);
    return ok("Quick Test pricing saved.");
  });
}

// ---- Approval executors (registered by the MCP layer, not here) ----
// Summaries are built only from the input and database state (no times), so the approval-time
// re-validation can compare them. No result carries a setup link.

type Bad = { ok: false; error: string };
const bad = (error: string): Bad => ({ ok: false, error });
const isBad = (v: unknown): v is Bad => typeof v === "object" && v !== null && (v as Bad).ok === false;
const obj = (input: unknown): Record<string, unknown> => (input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {});
const unknownKeys = (i: Record<string, unknown>, allowed: readonly string[]) => Object.keys(i).filter((k) => !allowed.includes(k));

// course_update: { slug, from: { status, priceCents }, ...fields to change }. `from` is the course's
// status and price as Claude read them; run refuses if either changed since.
type CourseInput = { slug: string; from: { status: string; priceCents: number | null }; patch: Partial<CourseEdit> };

function parseCourse(input: unknown): CourseInput | Bad {
  const i = obj(input);
  const extra = unknownKeys(i, ["slug", "from", ...COURSE_KEYS]);
  if (extra.length) return bad(`Unknown field: ${extra.join(", ")}.`);
  if (typeof i.slug !== "string" || !i.slug) return bad("slug is required.");
  const from = obj(i.from);
  if (typeof from.status !== "string" || !("priceCents" in from) || (from.priceCents !== null && typeof from.priceCents !== "number")) {
    return bad("from must be the course's current { status, priceCents }.");
  }
  const patch: Partial<CourseEdit> = {};
  for (const k of ["title", "short", "type", "status", "overview", "forWho"] as const) {
    if (i[k] === undefined) continue;
    if (typeof i[k] !== "string") return bad(`${k} must be text.`);
    (patch as Record<string, unknown>)[k] = (i[k] as string).trim();
  }
  for (const k of ["priceCents", "pages"] as const) {
    if (i[k] === undefined) continue;
    if (i[k] !== null && typeof i[k] !== "number") return bad(`${k} must be a whole number or null.`);
    patch[k] = i[k] as number | null;
  }
  for (const k of ["sort", "cppDiscountPct"] as const) {
    if (i[k] === undefined) continue;
    if (typeof i[k] !== "number") return bad(`${k} must be a whole number.`);
    patch[k] = i[k] as number;
  }
  if (i.cppIncluded !== undefined) {
    if (typeof i.cppIncluded !== "boolean") return bad("cppIncluded must be true or false.");
    patch.cppIncluded = i.cppIncluded;
  }
  return { slug: i.slug, from: { status: from.status, priceCents: from.priceCents as number | null }, patch };
}

const courseExecutor: Executor = {
  async validate(input) {
    const p = parseCourse(input);
    if (isBad(p)) return p;
    const [cur] = await sql()<CourseRow[]>`
      select slug, title, short, type, status, overview, for_who, price_cents, pages, sort, cpp_included, cpp_discount_pct
      from courses where slug = ${p.slug}`;
    if (!cur) return bad(COURSE_NOT_FOUND);
    if (p.from.status !== cur.status || p.from.priceCents !== cur.price_cents) {
      return bad(`${cur.short}'s status or price isn't what was given (now ${cur.status}, ${dollars(cur.price_cents)}). Read the course again.`);
    }
    const from = toEdit(cur);
    const to = { ...from, ...p.patch };
    if (to.status === from.status && to.priceCents === from.priceCents) {
      return bad("This edit doesn't change the status or price, so it doesn't need approval.");
    }
    const err = courseError(cur.slug, to);
    if (err) return bad(`${cur.short}: ${err}`);
    return { ok: true, summary: `Update the course "${cur.title}" (${cur.slug}): ${courseChanges(from, to)}.` };
  },
  async run(input, ctx) {
    const p = parseCourse(input);
    if (isBad(p)) return p;
    return updateCourse(ctx, p.slug, p.patch, { expect: p.from });
  },
};

// learner_enroll: { course, name, email }.
function parseEnroll(input: unknown): { course: string; name: string; email: string } | Bad {
  const i = obj(input);
  if (typeof i.course !== "string" || typeof i.name !== "string" || typeof i.email !== "string") return bad("course, name and email are required.");
  const name = i.name.trim();
  const email = i.email.trim().toLowerCase();
  if (name.length > 120) return bad("name can be at most 120 characters.");
  if (email.length > 160) return bad("email can be at most 160 characters.");
  if (!name || !EMAIL_RE.test(email)) return bad(badLearner(email));
  return { course: i.course.trim(), name, email };
}

const enrollExecutor: Executor = {
  async validate(input) {
    if (!mailProviders().length) return bad(NO_MAIL);
    const p = parseEnroll(input);
    if (isBad(p)) return p;
    const c = await getCourse(p.course);
    if (!c) return bad(COURSE_NOT_FOUND);
    if (!c.hasFile) return bad(`The ${c.title} has no course file on the site yet, so no one can be enrolled.`);
    const [m] = await sql()<{ name: string; role: string; status: string; enrolled: boolean }[]>`
      select name, role, status, exists (select 1 from course_enrollments e where e.member_id = members.id and e.course = ${c.slug}) as enrolled
      from members where lower(email) = ${p.email} limit 1`;
    if (m?.status === "disabled") return bad(`${m.name}'s account is disabled. Enable them first.`);
    if (m?.enrolled) return bad(`${m.name} is already enrolled in the ${c.title}.`);
    const then = !m
      ? "A learner account will be created and emailed a setup link."
      : m.status === "invited"
        ? `They have an account (${m.name}, ${m.role}) that isn't set up yet, so they will be emailed a new setup link.`
        : `They already have an account (${m.name}, ${m.role}) and will be emailed.`;
    return { ok: true, summary: `Enroll ${p.name} (${p.email}) in the ${c.title}. ${then}` };
  },
  async run(input, ctx) {
    const p = parseEnroll(input);
    if (isBad(p)) return p;
    const r = await enrollLearner(ctx, p, { strict: true });
    if (!r.ok) return r;
    const { memberId, emailed, invited } = r.data!;
    if (emailed) return ok(r.message, { memberId, emailed, invited });
    return ok(
      invited
        ? `Enrolled ${p.name}, but the setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.`
        : `Enrolled ${p.name}, but the email didn't send. They already have an account; let them know it's under My courses.`,
      { memberId, emailed, invited },
    );
  },
};

// price_item_save: { id?, category?, name?, sku?, description?, unit?, sl1Cents?, sl1MsrpCents?,
// sl3Cents?, sl3MsrpCents?, onlineCents?, productPath?, notes?, sort?, active? }. Without id it adds an
// item (category and name required); with id, fields left out keep their current values.
function parseItem(input: unknown): (Partial<PriceItemInput> & { id?: string }) | Bad {
  const i = obj(input);
  const extra = unknownKeys(i, ["id", ...ITEM_KEYS]);
  if (extra.length) return bad(`Unknown field: ${extra.join(", ")}.`);
  const out: Partial<PriceItemInput> & { id?: string } = {};
  if (i.id !== undefined) {
    const id = typeof i.id === "number" ? String(i.id) : i.id;
    if (typeof id !== "string" || !/^\d{1,18}$/.test(id)) return bad("id must be a price item id.");
    out.id = id;
  } else if (typeof i.category !== "string" || typeof i.name !== "string") return bad("category and name are required to add an item.");
  for (const k of ["category", "name"] as const) {
    if (i[k] === undefined) continue;
    if (typeof i[k] !== "string") return bad(`${k} must be text.`);
    out[k] = (i[k] as string).trim();
  }
  for (const k of ["sku", "description", "unit", "productPath", "notes"] as const) {
    if (i[k] === undefined) continue;
    if (i[k] !== null && typeof i[k] !== "string") return bad(`${k} must be text or null.`);
    out[k] = i[k] === null ? null : (i[k] as string).trim() || null;
  }
  for (const k of PRICE_KEYS) {
    if (i[k] === undefined) continue;
    if (i[k] !== null && !isInt(i[k], 0, MAX_CENTS)) return bad(`${k} must be a whole number of cents, or null.`);
    out[k] = i[k] as number | null;
  }
  if (i.sort !== undefined) {
    if (!isInt(i.sort, -99999, 99999)) return bad("sort must be a whole number.");
    out.sort = i.sort;
  }
  if (i.active !== undefined) {
    if (typeof i.active !== "boolean") return bad("active must be true or false.");
    out.active = i.active;
  }
  return out;
}

const describeNew = (v: PriceItemInput) => {
  const prices = PRICE_KEYS.filter((k) => v[k] !== null).map((k) => showPrice(k, v[k]));
  const rest = [v.sku && `SKU ${v.sku}`, v.unit && `unit ${v.unit}`, v.productPath && `page ${v.productPath}`, `sort ${v.sort}`, v.active ? "active" : "hidden"];
  return [prices.length ? prices.join(", ") : "no prices", ...rest.filter(Boolean)].join("; ");
};

const priceSaveExecutor: Executor = {
  async validate(input, ctx) {
    const p = parseItem(input);
    if (isBad(p)) return p;
    if (p.id === undefined) {
      const v = normalizeItem(ctx, { ...PRICE_DEFAULTS, category: "", name: "", ...defined(p) });
      const err = priceItemError(v);
      if (err) return bad(err);
      return { ok: true, summary: `Add the CPP price item "${v.name}" to ${categoryLabel(v.category)}: ${describeNew(v)}.` };
    }
    const [cur] = await sql()<PriceRow[]>`select * from cpp_price_items where id = ${p.id}`;
    if (!cur) return bad(PRICE_ITEM_NOT_FOUND);
    const from = fromPriceRow(cur);
    const v = normalizeItem(ctx, { ...from, ...defined(p) });
    const err = priceItemError(v);
    if (err) return bad(err);
    const changes = itemChanges(from, v);
    if (!changes.length) return bad(`Nothing to change: "${cur.name}" already says that.`);
    return { ok: true, summary: `Update the CPP price item #${cur.id} "${cur.name}" (${categoryLabel(cur.category)}): ${changes.join(", ")}.` };
  },
  async run(input, ctx) {
    const p = parseItem(input);
    if (isBad(p)) return p;
    const r = await savePriceItem(ctx, p, { strict: true });
    return r.ok ? ok(r.message, r.data) : r;
  },
};

function parseItemId(input: unknown): string | Bad {
  const raw = obj(input).id;
  const id = typeof raw === "number" ? String(raw) : raw;
  return typeof id === "string" && /^\d{1,18}$/.test(id) ? id : bad("id must be a price item id.");
}

const priceDeleteExecutor: Executor = {
  async validate(input) {
    const id = parseItemId(input);
    if (isBad(id)) return id;
    const [cur] = await sql()<PriceRow[]>`select * from cpp_price_items where id = ${id}`;
    if (!cur) return bad(PRICE_ITEM_NOT_FOUND);
    return { ok: true, summary: `Delete the CPP price item #${cur.id} "${cur.name}" (${categoryLabel(cur.category)}).` };
  },
  async run(input, ctx) {
    const id = parseItemId(input);
    if (isBad(id)) return id;
    return deletePriceItem(ctx, id);
  },
};

// settings_notify: { emails: string[] }.
function parseEmails(input: unknown): string[] | Bad {
  const e = obj(input).emails;
  if (!Array.isArray(e) || !e.every((x) => typeof x === "string")) return bad("emails must be a list of email addresses.");
  if (e.length > 20) return bad("Give at most 20 addresses.");
  if (e.some((x: string) => x.trim().length > 160)) return bad("Each address can be at most 160 characters.");
  return e as string[];
}

const notifyExecutor: Executor = {
  async validate(input) {
    const emails = parseEmails(input);
    if (isBad(emails)) return emails;
    const list = emails.map((s) => s.trim().toLowerCase()).filter(Boolean);
    const wrong = list.filter((x) => !EMAIL_RE.test(x));
    if (!list.length || wrong.length) return bad(wrong.length ? `Not a valid email: ${wrong.join(", ")}` : "Enter at least one email address.");
    const value = [...new Set(list)].join(", ");
    const now = await currentNotify(sql(), false);
    if (now === value) return bad(`Nothing to change: new leads already go to ${now}.`);
    return { ok: true, summary: `Email new website leads to ${value} (now ${now}).` };
  },
  async run(input, ctx) {
    const emails = parseEmails(input);
    if (isBad(emails)) return emails;
    return setNotifyEmails(ctx, emails, { strict: true });
  },
};

// settings_qt_pricing: { shippingCents, shipping2DayCents, shippingGroundCents, proctorNonObservedCents, proctorObservedCents }, all required.
function parseQt(input: unknown): QtPrices | Bad {
  const i = obj(input);
  const extra = unknownKeys(i, QT_KEYS);
  if (extra.length) return bad(`Unknown field: ${extra.join(", ")}.`);
  for (const k of QT_KEYS) if (!isInt(i[k], 0, 10_000_000)) return bad(`${k} must be a whole number of cents from 0 to 10000000.`);
  return Object.fromEntries(QT_KEYS.map((k) => [k, i[k]])) as QtPrices;
}

const qtExecutor: Executor = {
  async validate(input) {
    const p = parseQt(input);
    if (isBad(p)) return p;
    const now = await currentQt(sql(), false);
    if (QT_KEYS.every((k) => now[k] === p[k])) return bad("Nothing to change: Quick Test pricing already says that.");
    return { ok: true, summary: `Set Quick Test pricing: ${QT_KEYS.map((k) => `${QT_LABELS[k]} ${money(p[k])} (now ${money(now[k])})`).join(", ")}.` };
  },
  async run(input, ctx) {
    const p = parseQt(input);
    if (isBad(p)) return p;
    return setQtPricing(ctx, p, { strict: true });
  },
};

export const catalogExecutors: Record<
  "course_update" | "learner_enroll" | "price_item_save" | "price_item_delete" | "settings_notify" | "settings_qt_pricing",
  Executor
> = {
  course_update: courseExecutor,
  learner_enroll: enrollExecutor,
  price_item_save: priceSaveExecutor,
  price_item_delete: priceDeleteExecutor,
  settings_notify: notifyExecutor,
  settings_qt_pricing: qtExecutor,
};
