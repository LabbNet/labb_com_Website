import { beforeEach, describe, expect, it, vi } from "vitest";

// Characterization tests for POST /api/admin/{courses,learners,pricing,trade-shows,settings}: pin
// today's web behavior (flash text, link and kind, redirects, rows written) so the move to
// lib/admin/catalog.ts can't change it. No mail provider is configured, so nothing is sent.
const scope = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({
    get: (n: string) => (scope.cookies.has(n) ? { name: n, value: scope.cookies.get(n)! } : undefined),
    has: (n: string) => scope.cookies.has(n),
    set: (n: string, v: string) => void scope.cookies.set(n, v),
    delete: (n: string) => void scope.cookies.delete(n),
  }),
}));

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import { mailProviders } from "@/lib/mail";
import { COOKIE, sign } from "@/lib/session";
import { POST as COURSES } from "@/app/api/admin/courses/route";
import { POST as LEARNERS } from "@/app/api/admin/learners/route";
import { POST as PRICING } from "@/app/api/admin/pricing/route";
import { POST as TRADE } from "@/app/api/admin/trade-shows/route";
import { POST as SETTINGS } from "@/app/api/admin/settings/route";
import { makeAdmin, makeMember, resetDb } from "./helpers";

const SITE = "https://labb.test";
const IP = "10.1.2.3";

beforeEach(async () => {
  expect(mailProviders()).toEqual([]);
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": IP });
  scope.cookies = new Map();
});

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

type Handler = (r: Request) => Promise<Response>;
async function send(handler: Handler, path: string, body: Record<string, string>) {
  const res = await handler(
    new Request(`${SITE}${path}`, {
      method: "POST",
      headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": IP },
      body: new URLSearchParams(body).toString(),
    }),
  );
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.pathname + loc.search + loc.hash;
}

const flash = () => {
  const raw = scope.cookies.get("labb_flash");
  return raw ? (JSON.parse(raw) as { msg: string; link?: string; kind: string }) : null;
};
const clearFlash = () => scope.cookies.delete("labb_flash");
const audits = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events order by id`;

async function setup() {
  const admin = await makeAdmin({ name: "Ann Admin" });
  await signIn(admin);
  return { admin };
}

// ---- Courses ----

type CourseRow = {
  slug: string; title: string; short: string; type: string; status: string; overview: string; for_who: string; price_cents: number | null;
  pages: number | null; sort: number; cpp_included: boolean; cpp_discount_pct: number; updated_by: string | null;
};
async function seedCourse(slug: string, over: Partial<CourseRow> = {}) {
  await sql()`insert into courses (slug, title, short, type, overview, for_who, price_cents, pages, cpp_included, cpp_discount_pct, status, sort)
    values (${slug}, ${over.title ?? "Clinic Owners Course"}, ${over.short ?? "Clinic Owner"}, ${over.type ?? "position"}, ${over.overview ?? "An overview."},
      ${over.for_who ?? "Owners"}, ${over.price_cents === undefined ? 19900 : over.price_cents}, ${over.pages ?? null}, ${over.cpp_included ?? false},
      ${over.cpp_discount_pct ?? 50}, ${over.status ?? "coming"}, ${over.sort ?? 10})`;
}
const course = async (slug: string) =>
  (await sql()<CourseRow[]>`select slug, title, short, type, status, overview, for_who, price_cents, pages, sort, cpp_included, cpp_discount_pct, updated_by
    from courses where slug = ${slug}`)[0];
const COURSE_FORM = {
  slug: "clinic-owners", title: "Clinic Owners Course", short: "Clinic Owner", type: "position", status: "coming",
  overview: "An overview.", for_who: "Owners", price: "199", pages: "", sort: "10", cpp_discount: "50",
};
const postCourse = (f: Record<string, string>) => send(COURSES, "/api/admin/courses", f);

describe("POST /api/admin/courses", () => {
  it("saves every field and flashes the new short name and the status label", async () => {
    const { admin } = await setup();
    await seedCourse("clinic-owners");
    const to = await postCourse({ ...COURSE_FORM, title: "New Title", short: "New Short", type: "product", status: "live", overview: "New overview.",
      for_who: "Everyone", price: "$1,249.5", pages: "120", sort: "-3", cpp_included: "on", cpp_discount: "25" });
    expect(to).toBe("/admin/courses#clinic-owners");
    expect(flash()).toEqual({ msg: "Saved New Short. It is live and for sale.", kind: "ok" });
    expect(await course("clinic-owners")).toEqual({
      slug: "clinic-owners", title: "New Title", short: "New Short", type: "product", status: "live", overview: "New overview.", for_who: "Everyone",
      price_cents: 124950, pages: 120, sort: -3, cpp_included: true, cpp_discount_pct: 25, updated_by: admin.id,
    });
    await postCourse({ ...COURSE_FORM, status: "coming" });
    expect(flash()!.msg).toBe("Saved Clinic Owner. It is listed as coming soon.");
    await postCourse({ ...COURSE_FORM, status: "draft", price: "" });
    expect(flash()!.msg).toBe("Saved Clinic Owner. It is a hidden draft.");
    expect((await course("clinic-owners")).price_cents).toBeNull();
    expect((await course("clinic-owners")).cpp_included).toBe(false);
  });

  it("a missing cpp_discount keeps the current one; a blank sort keeps the current sort; a blank discount is 0", async () => {
    await setup();
    await seedCourse("clinic-owners", { cpp_discount_pct: 40, sort: 7 });
    const { cpp_discount: _d, ...noDisc } = COURSE_FORM;
    await postCourse({ ...noDisc, sort: "" });
    expect(await course("clinic-owners")).toMatchObject({ cpp_discount_pct: 40, sort: 7 });
    await postCourse({ ...COURSE_FORM, cpp_discount: "" });
    expect((await course("clinic-owners")).cpp_discount_pct).toBe(0);
  });

  it("each error, in order, prefixed with the current short name; nothing saved", async () => {
    await setup();
    await seedCourse("clinic-owners", { short: "Old Short" });
    await seedCourse("future-course", { short: "Future" });
    const cases: [Record<string, string>, string][] = [
      [{ title: "" }, "Enter a course name and a short name."],
      [{ short: "", type: "nope" }, "Enter a course name and a short name."],
      [{ type: "nope" }, "Choose a course type."],
      [{ status: "gone" }, "Choose a status."],
      [{ price: "12.345" }, "Enter the price as a number, for example 199 or 199.00."],
      [{ price: "abc", pages: "x" }, "Enter the price as a number, for example 199 or 199.00."],
      [{ pages: "0" }, "Enter pages as a whole number, or leave it blank."],
      [{ cpp_discount: "101" }, "Enter the CPP discount as a whole percent from 0 to 100."],
      [{ sort: "1.5" }, "Enter the list order as a whole number."],
      [{ status: "live", price: "", overview: "" }, "Set a price before making the course live."],
      [{ overview: "" }, "Enter a short overview."],
    ];
    for (const [over, msg] of cases) {
      clearFlash();
      expect(await postCourse({ ...COURSE_FORM, short: "Typed Short", ...over })).toBe("/admin/courses#clinic-owners");
      expect(flash()).toEqual({ msg: `Old Short: ${msg}`, kind: "error" });
    }
    await postCourse({ ...COURSE_FORM, slug: "future-course", status: "live" });
    expect(flash()).toEqual({ msg: "Future: This course has no course file on the site yet, so it can't go live. Use Coming soon.", kind: "error" });
    expect((await course("clinic-owners")).short).toBe("Old Short");
    expect((await course("future-course")).status).toBe("coming");
  });

  it("an unknown slug redirects to the list with no flash; auth and cross-site redirect", async () => {
    await setup();
    expect(await postCourse({ ...COURSE_FORM, slug: "nope" })).toBe("/admin/courses");
    expect(await postCourse({ ...COURSE_FORM, slug: "Bad Slug!" })).toBe("/admin/courses");
    expect(flash()).toBeNull();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test" });
    expect(await postCourse(COURSE_FORM)).toBe("/admin/courses");
    scope.cookies = new Map();
    expect(await postCourse(COURSE_FORM)).toBe("/login?next=/admin/courses");
    await signIn(await makeMember());
    expect(await postCourse(COURSE_FORM)).toBe("/login?next=/admin/courses");
  });
});

// ---- Learners ----

const postLearner = (f: Record<string, string>) => send(LEARNERS, "/api/admin/learners", f);
const enrollments = () =>
  sql()<{ email: string; role: string; status: string; course: string; source: string; created_by: string | null }[]>`
    select m.email, m.role, m.status, e.course, e.source, e.created_by from course_enrollments e join members m on m.id = e.member_id order by e.id`;

describe("POST /api/admin/learners", () => {
  it("a new learner with no mail: account and enrollment, error flash with the setup link", async () => {
    const { admin } = await setup();
    await seedCourse("clinic-owners", { title: "Clinic Owners Course" });
    expect(await postLearner({ course: "clinic-owners", name: "Lee Learner", email: "Lee@Example.test" })).toBe("/admin/learners");
    const f = flash()!;
    expect(f).toMatchObject({ msg: "Enrolled Lee Learner. Email isn't working, so send them this setup link (expires in 7 days):", kind: "error" });
    expect(f.link).toMatch(/^https:\/\/labb\.test\/account\/setup\?token=/);
    expect(await enrollments()).toEqual([{ email: "lee@example.test", role: "learner", status: "invited", course: "clinic-owners", source: "admin", created_by: admin.id }]);
  });

  it("an existing active account: enrolled, ok flash, no link", async () => {
    await setup();
    await seedCourse("clinic-owners");
    await makeMember({ name: "Mo Member", email: "mo@example.test" });
    await postLearner({ course: "clinic-owners", name: "Whatever", email: "mo@example.test" });
    expect(flash()).toEqual({ msg: "Enrolled Whatever. They already have an account; let them know it's under My courses.", kind: "ok" });
    expect((await enrollments()).map((e) => [e.email, e.role])).toEqual([["mo@example.test", "member"]]);
  });

  it("an existing invited account gets a new setup link", async () => {
    await setup();
    await seedCourse("clinic-owners");
    await makeMember({ name: "Ivy", email: "ivy@example.test", status: "invited" });
    await postLearner({ course: "clinic-owners", name: "Ivy", email: "ivy@example.test" });
    expect(flash()).toMatchObject({ msg: "Enrolled Ivy. Email isn't working, so send them this setup link (expires in 7 days):", kind: "error" });
    expect(flash()!.link).toMatch(/token=/);
  });

  it("bad input, an unknown course or one without a file: the same error, nothing written", async () => {
    await setup();
    await seedCourse("clinic-owners");
    await seedCourse("future-course");
    for (const [f, got] of [
      [{ course: "clinic-owners", name: "", email: "a@example.test" }, "a@example.test"],
      [{ course: "clinic-owners", name: "A", email: "nope" }, "nope"],
      [{ course: "clinic-owners", name: "A", email: "" }, "blank"],
      [{ course: "nope", name: "A", email: "a@example.test" }, "a@example.test"],
      [{ course: "future-course", name: "A", email: "a@example.test" }, "a@example.test"],
    ] as const) {
      clearFlash();
      expect(await postLearner(f)).toBe("/admin/learners");
      expect(flash()).toEqual({ msg: `Enter a name and a valid email (received "${got}").`, kind: "error" });
    }
    expect(await enrollments()).toEqual([]);
  });

  it("auth and cross-site redirect", async () => {
    expect(await postLearner({ course: "clinic-owners", name: "A", email: "a@example.test" })).toBe("/login?next=/admin/learners");
    await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test" });
    expect(await postLearner({ course: "clinic-owners", name: "A", email: "a@example.test" })).toBe("/admin/learners");
  });
});

// ---- Pricing ----

const postPrice = (f: Record<string, string>) => send(PRICING, "/api/admin/pricing", f);
type PriceRow = {
  id: string; category: string; name: string; sku: string | null; description: string | null; unit: string | null; sl1_cents: number | null;
  sl1_msrp_cents: number | null; sl3_cents: number | null; sl3_msrp_cents: number | null; online_cents: number | null; product_path: string | null;
  notes: string | null; sort: number; active: boolean; updated_by: string | null;
};
const prices = () =>
  sql()<PriceRow[]>`select id, category, name, sku, description, unit, sl1_cents, sl1_msrp_cents, sl3_cents, sl3_msrp_cents, online_cents, product_path,
    notes, sort, active, updated_by from cpp_price_items order by id`;
const PRICE_FORM = { action: "add", category: "rapid-kits", name: "Cup 12", sl1: "12.50", sl1_msrp: "", sl3: "$1,000", sl3_msrp: "", online: "20" };

describe("POST /api/admin/pricing", () => {
  it("add stores every field and flashes 'Added X.'; the back link keeps the category", async () => {
    const { admin } = await setup();
    const to = await postPrice({ ...PRICE_FORM, sku: "UA-12", description: "Desc", unit: "box of 25", product_path: "/labbhr", notes: "Note", sort: "5", active: "no" });
    expect(to).toBe("/admin/pricing#rapid-kits");
    expect(flash()).toEqual({ msg: "Added Cup 12.", kind: "ok" });
    expect(await prices()).toEqual([{
      id: "1", category: "rapid-kits", name: "Cup 12", sku: "UA-12", description: "Desc", unit: "box of 25", sl1_cents: 1250, sl1_msrp_cents: null,
      sl3_cents: 100000, sl3_msrp_cents: null, online_cents: 2000, product_path: "/labbhr", notes: "Note", sort: 5, active: false, updated_by: admin.id,
    }]);
  });

  it("defaults: blank optional fields are null, an unknown product page is dropped, sort 0 or text is 100, active unless 'no'", async () => {
    await setup();
    await postPrice({ ...PRICE_FORM, product_path: "/evil", sort: "0" });
    await postPrice({ ...PRICE_FORM, sort: "abc", active: "yes" });
    const [a, b] = await prices();
    expect(a).toMatchObject({ sku: null, description: null, unit: null, product_path: null, notes: null, sort: 100, active: true });
    expect(b).toMatchObject({ sort: 100, active: true });
  });

  it("update saves by id; a missing id still flashes 'Saved'; a non-numeric id adds a new item", async () => {
    await setup();
    await postPrice(PRICE_FORM);
    expect(await postPrice({ ...PRICE_FORM, action: "update", id: "1", category: "readers", name: "Reader" })).toBe("/admin/pricing#readers");
    expect(flash()).toEqual({ msg: "Saved Reader.", kind: "ok" });
    expect((await prices())[0]).toMatchObject({ category: "readers", name: "Reader" });
    await postPrice({ ...PRICE_FORM, action: "update", id: "999", name: "Ghost" });
    expect(flash()).toEqual({ msg: "Saved Ghost.", kind: "ok" });
    await postPrice({ ...PRICE_FORM, action: "update", id: "x1", name: "Fresh" });
    expect(flash()).toEqual({ msg: "Added Fresh.", kind: "ok" });
    expect((await prices()).map((p) => p.name)).toEqual(["Reader", "Fresh"]);
  });

  it("errors: category or name, then prices; the back link drops a bad category", async () => {
    await setup();
    expect(await postPrice({ ...PRICE_FORM, category: "nope", sl1: "abc" })).toBe("/admin/pricing");
    expect(flash()).toEqual({ msg: "Choose a category and enter a product name.", kind: "error" });
    await postPrice({ ...PRICE_FORM, name: "" });
    expect(flash()).toEqual({ msg: "Choose a category and enter a product name.", kind: "error" });
    expect(await postPrice({ ...PRICE_FORM, online: "1.234" })).toBe("/admin/pricing#rapid-kits");
    expect(flash()).toEqual({ msg: "Enter prices as numbers, for example 12.50.", kind: "error" });
    await postPrice({ ...PRICE_FORM, action: "update", id: "1", sl3: "-1" });
    expect(flash()).toEqual({ msg: "Enter prices as numbers, for example 12.50.", kind: "error" });
    expect(await prices()).toEqual([]);
  });

  it("delete flashes 'Deleted X.'; a bad or missing id flashes nothing", async () => {
    await setup();
    await postPrice(PRICE_FORM);
    clearFlash();
    expect(await postPrice({ action: "delete", id: "999", category: "readers" })).toBe("/admin/pricing#readers");
    expect(await postPrice({ action: "delete", id: "abc" })).toBe("/admin/pricing");
    expect(flash()).toBeNull();
    await postPrice({ action: "delete", id: "1" });
    expect(flash()).toEqual({ msg: "Deleted Cup 12.", kind: "ok" });
    expect(await prices()).toEqual([]);
  });

  it("auth and cross-site redirect", async () => {
    expect(await postPrice(PRICE_FORM)).toBe("/login?next=/admin/pricing");
    await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test" });
    expect(await postPrice(PRICE_FORM)).toBe("/admin/pricing");
    expect(await prices()).toEqual([]);
  });
});

// ---- Trade shows ----

const postShow = (f: Record<string, string>) => send(TRADE, "/api/admin/trade-shows", f);
async function seedShow() {
  const m = await makeMember({ name: "Show Member" });
  const [r] = await sql()<{ id: string }[]>`insert into trade_show_requests (member_id, show_name, show_city, show_state, start_date)
    values (${m.id}, 'Expo West', 'Austin', 'TX', '2027-03-01') returning id`;
  return r.id;
}
const show = async (id: string) =>
  (await sql()<{ status: string; admin_note: string | null }[]>`select status, admin_note from trade_show_requests where id = ${id}`)[0];

describe("POST /api/admin/trade-shows", () => {
  it("sets status and note and flashes '<show>: <label>.'; a blank note clears it", async () => {
    await setup();
    const id = await seedShow();
    expect(await postShow({ id, status: "approved", admin_note: "Ships Monday" })).toBe("/admin/trade-shows");
    expect(flash()).toEqual({ msg: "Expo West: Approved.", kind: "ok" });
    expect(await show(id)).toEqual({ status: "approved", admin_note: "Ships Monday" });
    await postShow({ id, status: "shipped", admin_note: "" });
    expect(flash()!.msg).toBe("Expo West: Shipped.");
    expect(await show(id)).toEqual({ status: "shipped", admin_note: null });
  });

  it("a 500-character note ending in a space is stored as cut (no second trim)", async () => {
    await setup();
    const id = await seedShow();
    await postShow({ id, status: "approved", admin_note: `${"x".repeat(499)} tail` });
    expect((await show(id)).admin_note).toBe(`${"x".repeat(499)} `);
  });

  it("a bad id or status redirects silently; a missing row flashes nothing", async () => {
    await setup();
    const id = await seedShow();
    expect(await postShow({ id, status: "lost" })).toBe("/admin/trade-shows");
    expect(await postShow({ id: "abc", status: "approved" })).toBe("/admin/trade-shows");
    expect(await postShow({ id: "999", status: "approved" })).toBe("/admin/trade-shows");
    expect(flash()).toBeNull();
    expect(await show(id)).toEqual({ status: "requested", admin_note: null });
  });

  it("auth and cross-site redirect", async () => {
    expect(await postShow({ id: "1", status: "approved" })).toBe("/login?next=/admin/trade-shows");
    await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test" });
    expect(await postShow({ id: "1", status: "approved" })).toBe("/admin/trade-shows");
  });
});

// ---- Settings ----

const postSettings = (f: Record<string, string>) => send(SETTINGS, "/api/admin/settings", f);
const setting = async (key: string) =>
  (await sql()<{ value: string; updated_by: string | null }[]>`select value, updated_by from site_settings where key = ${key}`)[0] ?? null;
const PRICING_FORM = { action: "pricing", shipping: "39", shipping2: "$25.00", shippingGround: "15.5", proctorNon: "30", proctorObs: "1,060" };

describe("POST /api/admin/settings", () => {
  it("notify: stores the deduplicated list; the flash lists them as typed (lowercased)", async () => {
    const { admin } = await setup();
    expect(await postSettings({ action: "notify", emails: "A@Example.test, b@example.test;a@example.test  c@example.test" })).toBe("/admin/settings");
    expect(flash()).toEqual({ msg: "New leads will be emailed to a@example.test, b@example.test, a@example.test, c@example.test.", kind: "ok" });
    expect(await setting("lead_notify_emails")).toEqual({ value: "a@example.test, b@example.test, c@example.test", updated_by: admin.id });
  });

  it("notify errors: bad emails listed; an empty list", async () => {
    await setup();
    await postSettings({ action: "notify", emails: "ok@example.test, x, y@" });
    expect(flash()).toEqual({ msg: "Not a valid email: x, y@", kind: "error" });
    await postSettings({ action: "notify", emails: " , ; " });
    expect(flash()).toEqual({ msg: "Enter at least one email address.", kind: "error" });
    expect(await setting("lead_notify_emails")).toBeNull();
  });

  it("pricing: dollars to cents, a blank field is 0; a negative or non-number is refused", async () => {
    const { admin } = await setup();
    await postSettings({ ...PRICING_FORM, shippingGround: "" });
    expect(flash()).toEqual({ msg: "Quick Test pricing saved.", kind: "ok" });
    const s = await setting("quick_test_pricing");
    expect(JSON.parse(s!.value)).toEqual({ shippingCents: 3900, shipping2DayCents: 2500, shippingGroundCents: 0, proctorNonObservedCents: 3000, proctorObservedCents: 106000 });
    expect(s!.updated_by).toBe(admin.id);
    for (const bad of ["-1", "abc"]) {
      clearFlash();
      await postSettings({ ...PRICING_FORM, proctorNon: bad });
      expect(flash()).toEqual({ msg: "Check the prices: every field needs a number of 0 or more.", kind: "error" });
    }
    expect(JSON.parse((await setting("quick_test_pricing"))!.value).proctorNonObservedCents).toBe(3000);
  });

  it("test (web only, unchanged): with no mail set up it flashes the could-not-send error", async () => {
    await setup();
    await postSettings({ action: "notify", emails: "ops@example.test" });
    await postSettings({ action: "test" });
    expect(flash()).toEqual({ msg: "The test email could not be sent. Check the email settings on Render.", kind: "error" });
  });

  it("an unknown action redirects with no flash; auth and cross-site redirect", async () => {
    await setup();
    expect(await postSettings({ action: "nope" })).toBe("/admin/settings");
    expect(flash()).toBeNull();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test" });
    expect(await postSettings({ action: "notify", emails: "a@example.test" })).toBe("/admin/settings");
    scope.cookies = new Map();
    expect(await postSettings({ action: "notify", emails: "a@example.test" })).toBe("/login?next=/admin/settings");
    expect(await setting("lead_notify_emails")).toBeNull();
  });
});

// Added with the refactor (not characterization): every web write adds one admin_events row
// (enrollment adds two: enroll_started before grantCourse, then the outcome).
describe("audit rows from the web", () => {
  it("course, learner, price item, trade show and settings writes each add one channel 'web' row; refusals add none", async () => {
    const { admin } = await setup();
    await seedCourse("clinic-owners");
    const showId = await seedShow();
    // Refusals and no-ops first.
    await postCourse({ ...COURSE_FORM, title: "" });
    await postLearner({ course: "clinic-owners", name: "", email: "x@example.test" });
    await postPrice({ ...PRICE_FORM, name: "" });
    await postPrice({ action: "delete", id: "999" });
    await postShow({ id: "999", status: "approved" });
    await postSettings({ action: "notify", emails: "x" });
    await postSettings({ ...PRICING_FORM, shipping: "-1" });
    await postSettings({ action: "test" });
    expect(await audits()).toEqual([]);

    await postCourse({ ...COURSE_FORM, price: "249" });
    await postLearner({ course: "clinic-owners", name: "Lee", email: "lee@example.test" });
    const [lee] = await sql()<{ id: string }[]>`select id from members where email = 'lee@example.test'`;
    await postPrice(PRICE_FORM);
    await postPrice({ ...PRICE_FORM, action: "update", id: "1", name: "Cup 13" });
    await postPrice({ action: "delete", id: "1" });
    await postShow({ id: showId, status: "approved", admin_note: "ok" });
    await postSettings({ action: "notify", emails: "a@example.test" });
    await postSettings(PRICING_FORM);
    const a = await audits();
    expect(a.every((r) => r.channel === "web" && r.actor_id === admin.id)).toBe(true);
    expect(a.map((r) => [r.entity, r.entity_id, r.action, r.detail])).toEqual([
      ["course", "clinic-owners", "updated", "price $199.00 → $249.00"],
      ["learner", null, "enroll_started", "clinic-owners: lee@example.test"],
      ["learner", lee.id, "enrolled", "clinic-owners: new account, link only"],
      ["price_item", "1", "created", "Cup 12"],
      ["price_item", "1", "saved", "Cup 13"],
      ["price_item", "1", "deleted", "Cup 13"],
      ["trade_show", showId, "status", "approved"],
      ["settings", "lead_notify_emails", "saved", "a@example.test"],
      ["settings", "quick_test_pricing", "saved", "shipping 3900, 2-day 2500, ground 1550, proctor non-observed 3000, proctor observed 106000"],
    ]);
  });
});
