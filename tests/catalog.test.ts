import { beforeEach, describe, expect, it, vi } from "vitest";

// lib/mail is replaced with an in-memory fake: nothing can reach a mail provider, and a test can
// pretend mail is set up (providers non-empty) to exercise learner_enroll.
const mail = vi.hoisted(() => ({
  providers: [] as string[],
  sendOk: false,
  throwOnSend: false,
  sent: [] as { to: string; subject: string; text: string }[],
}));
vi.mock("@/lib/mail", async (orig) => {
  const real = await orig<typeof import("@/lib/mail")>();
  return {
    ...real,
    mailProviders: () => [...mail.providers],
    sendMail: async (to: string | string[], subject: string, _html: string, text: string) => {
      if (mail.throwOnSend) throw new Error("fake provider down");
      mail.sent.push({ to: String(to), subject, text });
      return mail.sendOk;
    },
  };
});

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import type { AdminCtx } from "@/lib/admin/context";
import {
  catalogExecutors,
  deletePriceItem,
  enrollLearner,
  courseSnapshot,
  enrollState,
  notifySnapshot,
  priceItemSnapshot,
  qtSnapshot,
  savePriceItem,
  setNotifyEmails,
  setQtPricing,
  setTradeShowStatus,
  updateCourse,
} from "@/lib/admin/catalog";
import { NO_MAIL } from "@/lib/admin/members";
import { decidePending, proposeAction, registerExecutor, type Executor } from "@/lib/pending";
import { makeAdmin, makeMember, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  mail.providers = [];
  mail.sendOk = false;
  mail.throwOnSend = false;
  mail.sent = [];
});

const claude = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });
const web = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "web", ip: "10.0.0.1" });
const E = catalogExecutors;
const CHANGED = { ok: false, error: "Changed since this was requested. Ask Claude again." };

const audits = () =>
  sql()<{ channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select channel, entity, entity_id, action, detail from admin_events where entity <> 'pending_action' order by id`;
const noLink = (v: unknown) => {
  const s = JSON.stringify(v);
  expect(s).not.toMatch(/token=/);
  expect(s).not.toMatch(/setupLink/);
};

async function seedCourse(slug: string, over: { status?: string; price_cents?: number | null; short?: string; title?: string } = {}) {
  await sql()`insert into courses (slug, title, short, type, overview, for_who, price_cents, status, sort, cpp_discount_pct)
    values (${slug}, ${over.title ?? "Clinic Owners Course"}, ${over.short ?? "Clinic Owner"}, 'position', 'An overview.', 'Owners',
      ${over.price_cents === undefined ? 19900 : over.price_cents}, ${over.status ?? "coming"}, 10, 50)`;
}
const course = async (slug: string) =>
  (await sql()<{ title: string; status: string; price_cents: number | null; overview: string }[]>`
    select title, status, price_cents, overview from courses where slug = ${slug}`)[0];

async function seedItem(name = "Cup 12") {
  const [r] = await sql()<{ id: string }[]>`insert into cpp_price_items (category, name, sl1_cents) values ('rapid-kits', ${name}, 1250) returning id`;
  return r.id;
}

describe("updateCourse", () => {
  it("live without a price → 'Set a price before making the course live.' (prefixed with the short name)", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners", { price_cents: null });
    expect(await updateCourse(claude(admin), "clinic-owners", { status: "live" })).toEqual({
      ok: false,
      error: "Clinic Owner: Set a price before making the course live.",
    });
    expect((await course("clinic-owners")).status).toBe("coming");
    expect(await audits()).toEqual([]);
  });

  it("a partial edit keeps the other fields; Claude text is trimmed; one claude audit row", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    expect(await updateCourse(claude(admin), "clinic-owners", { overview: "  Better overview.  " })).toEqual({
      ok: true,
      message: "Saved Clinic Owner. It is listed as coming soon.",
    });
    expect(await course("clinic-owners")).toEqual({ title: "Clinic Owners Course", status: "coming", price_cents: 19900, overview: "Better overview." });
    expect(await audits()).toEqual([{ channel: "claude", entity: "course", entity_id: "clinic-owners", action: "updated", detail: "overview" }]);
  });

  it("refuses a bad type, over-long text and an unknown course", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    expect(await updateCourse(claude(admin), "clinic-owners", { type: "constructor" as never })).toEqual({ ok: false, error: "Clinic Owner: Choose a course type." });
    expect(await updateCourse(claude(admin), "clinic-owners", { title: "x".repeat(161) })).toEqual({
      ok: false,
      error: "Clinic Owner: The course name can be at most 160 characters.",
    });
    expect(await updateCourse(claude(admin), "nope", { title: "X" })).toEqual({ ok: false, error: "Course not found." });
    expect(await updateCourse(claude(admin), "Bad Slug", { title: "X" })).toEqual({ ok: false, error: "Course not found." });
  });

  it("expect: refuses when the status or price differs, and writes nothing", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    expect(await updateCourse(claude(admin), "clinic-owners", { status: "live" }, { expect: { status: "draft", priceCents: 19900 } })).toEqual(CHANGED);
    // Any field in expect counts, not just status and price.
    expect(
      await updateCourse(claude(admin), "clinic-owners", { status: "live", title: "B" }, { expect: { status: "coming", priceCents: 19900, title: "A" } }),
    ).toEqual(CHANGED);
    expect((await course("clinic-owners")).status).toBe("coming");
    expect(await audits()).toEqual([]);
  });
});

describe("updateCourse instant (the non-gated tool path)", () => {
  it("refuses a status or price change, and writes nothing", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const NEEDS = { ok: false, error: "This changes the course's status or price, so it needs approval." };
    expect(await updateCourse(claude(admin), "clinic-owners", { status: "draft" }, { instant: true })).toEqual(NEEDS);
    expect(await updateCourse(claude(admin), "clinic-owners", { priceCents: 1 }, { instant: true })).toEqual(NEEDS);
    expect((await course("clinic-owners")).status).toBe("coming");
    expect(await audits()).toEqual([]);
    expect(await updateCourse(claude(admin), "clinic-owners", { overview: "New.", status: "coming", priceCents: 19900 }, { instant: true })).toEqual({
      ok: true,
      message: "Saved Clinic Owner. It is listed as coming soon.",
    });
  });

  it("a status read before someone else changed it can't be written back without approval", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    // Claude read "coming"; the course went to draft before the instant edit arrived.
    await sql()`update courses set status = 'draft' where slug = 'clinic-owners'`;
    expect(await updateCourse(claude(admin), "clinic-owners", { status: "coming", overview: "New." }, { instant: true })).toEqual({
      ok: false,
      error: "This changes the course's status or price, so it needs approval.",
    });
    expect(await course("clinic-owners")).toMatchObject({ status: "draft", overview: "An overview." });
    expect(await audits()).toEqual([]);
  });
});

describe("enrollLearner", () => {
  it("web with no mail: the result carries the setup link; strict refuses before any write", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    expect(await enrollLearner(claude(admin), { course: "clinic-owners", name: "Lee", email: "lee@example.test" }, { strict: true })).toEqual({
      ok: false,
      error: NO_MAIL,
    });
    expect((await sql()`select 1 from members where email = 'lee@example.test'`).length).toBe(0);
    const r = await enrollLearner(web(admin), { course: "clinic-owners", name: "Lee", email: "lee@example.test" });
    expect(r.ok && r.data!.setupLink).toMatch(/^https:\/\/labb\.test\/account\/setup\?token=/);
  });
});

describe("learner_enroll never reaches a Labb admin or reader account (Task 8C)", () => {
  it("validate and the strict write refuse an invited admin or reader (no setup email, no enrollment); the web still enrolls", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    for (const role of ["admin", "reader"]) {
      const m = await makeMember({ name: `Staff ${role}`, email: `staff-${role}@example.test`, role, status: "invited" });
      const input = { course: "clinic-owners", name: "Staff", email: m.email, expect: "invited" };
      const msg = { ok: false, error: `Staff ${role} is a Labb admin or reader account. Enroll them from /admin/learners instead.` };
      expect(await E.learner_enroll.validate(input, claude(admin))).toEqual(msg);
      expect(await E.learner_enroll.run(input, claude(admin))).toEqual(msg);
      expect(await enrollLearner(claude(admin), { course: "clinic-owners", name: "Staff", email: m.email }, { strict: true })).toEqual(msg);
      expect(await sql()`select 1 from course_enrollments where member_id = ${m.id}`).toHaveLength(0);
      expect(await sql()`select 1 from member_tokens where member_id = ${m.id}`).toHaveLength(0);
    }
    expect(mail.sent).toEqual([]);
    // The web path (main's learners route) is unchanged.
    const r = await enrollLearner(web(admin), { course: "clinic-owners", name: "Staff", email: "staff-reader@example.test" });
    expect(r.ok).toBe(true);
  });
});

describe("savePriceItem / deletePriceItem", () => {
  it("a non-numeric price → 'Enter prices as numbers, for example 12.50.'", async () => {
    const admin = await makeAdmin();
    expect(await savePriceItem(claude(admin), { category: "rapid-kits", name: "Cup", sl1Cents: NaN })).toEqual({
      ok: false,
      error: "Enter prices as numbers, for example 12.50.",
    });
    expect(await savePriceItem(claude(admin), { category: "rapid-kits", name: "Cup", onlineCents: "12" as never })).toEqual({
      ok: false,
      error: "Enter prices as numbers, for example 12.50.",
    });
    expect(await savePriceItem(claude(admin), { category: "rapid-kits", name: "Cup", productPath: "/evil" })).toEqual({
      ok: false,
      error: "Choose a product page from the list, or none.",
    });
  });

  it("strict: a missing id and a no-op fail; web keeps 'Saved' for a missing id", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await savePriceItem(claude(admin), { id: "999", name: "X" }, { strict: true })).toEqual({ ok: false, error: "Price item not found." });
    expect(await savePriceItem(claude(admin), { id, sl1Cents: 1250 }, { strict: true })).toEqual({ ok: false, error: "Already set; nothing to change." });
    expect(await savePriceItem(web(admin), { id: "999", category: "rapid-kits", name: "Ghost" })).toEqual({ ok: true, message: "Saved Ghost.", data: { id: null } });
    expect(await audits()).toEqual([]);
    expect(await savePriceItem(claude(admin), { id, sl1Cents: 1300 }, { strict: true })).toEqual({ ok: true, message: "Saved Cup 12.", data: { id } });
    expect(await deletePriceItem(claude(admin), id)).toEqual({ ok: true, message: "Deleted Cup 12." });
    expect(await deletePriceItem(claude(admin), id)).toEqual({ ok: false, error: "Price item not found." });
    expect((await audits()).map((a) => [a.channel, a.action, a.detail])).toEqual([["claude", "saved", "Cup 12"], ["claude", "deleted", "Cup 12"]]);
  });
});

describe("setTradeShowStatus", () => {
  it("an invalid status fails; a valid one saves with a trimmed note (Claude) and one audit row", async () => {
    const admin = await makeAdmin();
    const m = await makeMember();
    const [{ id }] = await sql()<{ id: string }[]>`insert into trade_show_requests (member_id, show_name, show_city, show_state, start_date)
      values (${m.id}, 'Expo West', 'Austin', 'TX', '2027-03-01') returning id`;
    expect(await setTradeShowStatus(claude(admin), id, "lost", null)).toEqual({ ok: false, error: "Choose a status: requested, approved, shipped or declined." });
    expect(await setTradeShowStatus(claude(admin), "999", "approved", null)).toEqual({ ok: false, error: "Trade show request not found." });
    expect(await setTradeShowStatus(claude(admin), id, "approved", "x".repeat(501))).toEqual({ ok: false, error: "The note can be at most 500 characters." });
    expect(await setTradeShowStatus(claude(admin), id, "approved", "  Ships Monday  ")).toEqual({ ok: true, message: "Expo West: Approved." });
    const [row] = await sql()<{ admin_note: string }[]>`select admin_note from trade_show_requests where id = ${id}`;
    expect(row.admin_note).toBe("Ships Monday");
    expect(await audits()).toEqual([{ channel: "claude", entity: "trade_show", entity_id: id, action: "status", detail: "approved" }]);
  });
});

describe("setTradeShowStatus never reaches a staff-owned request through Claude (Task 8 fixes B)", () => {
  it("Claude: not found, nothing changes and no audit row, even with the note given (no pre-read); the web still updates", async () => {
    for (const role of ["admin", "reader"]) {
      await resetDb();
      const a = await makeAdmin();
      const staff = await makeMember({ role });
      const [{ id }] = await sql()<{ id: string }[]>`insert into trade_show_requests (member_id, show_name, show_city, show_state, start_date)
        values (${staff.id}, 'Staff Expo', 'Austin', 'TX', '2027-03-01') returning id`;
      expect(await setTradeShowStatus(claude(a), id, "approved", "Note"), role).toEqual({ ok: false, error: "Trade show request not found." });
      expect((await sql()`select status, admin_note from trade_show_requests where id = ${id}`)[0]).toEqual({ status: "requested", admin_note: null });
      expect(await audits()).toEqual([]);
      expect(await setTradeShowStatus(web(a), id, "approved", null)).toEqual({ ok: true, message: "Staff Expo: Approved." });
    }
  });
});

describe("settings", () => {
  it("notify with a bad email → 'Not a valid email: x'", async () => {
    const admin = await makeAdmin();
    expect(await setNotifyEmails(claude(admin), ["x"])).toEqual({ ok: false, error: "Not a valid email: x" });
    expect(await setNotifyEmails(claude(admin), [])).toEqual({ ok: false, error: "Enter at least one email address." });
  });

  it("QT pricing refuses negatives and non-numbers; strict refuses a no-op", async () => {
    const admin = await makeAdmin();
    const p = { shippingCents: 3900, shipping2DayCents: 2500, shippingGroundCents: 1500, proctorNonObservedCents: 3000, proctorObservedCents: 6000 };
    expect(await setQtPricing(claude(admin), { ...p, shippingCents: -1 })).toEqual({ ok: false, error: "Check the prices: every field needs a number of 0 or more." });
    expect(await setQtPricing(claude(admin), { ...p, shippingCents: NaN })).toEqual({ ok: false, error: "Check the prices: every field needs a number of 0 or more." });
    // The defaults are what's in effect with nothing saved.
    expect(await setQtPricing(claude(admin), p, { strict: true })).toEqual({ ok: false, error: "Already set; nothing to change." });
    expect(await setQtPricing(claude(admin), { ...p, shippingCents: 4000 }, { strict: true })).toEqual({ ok: true, message: "Quick Test pricing saved." });
  });
});

describe("catalogExecutors: validate and summaries", () => {
  it("course_update: needs from, a status or price change, and a valid result; summary is stable", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const from = { status: "coming", priceCents: 19900 };
    const NEED_FROM = { ok: false, error: "from must be the course's current values: status, priceCents and every field being changed." };
    expect(await E.course_update.validate({ slug: "clinic-owners", status: "live" }, claude(admin))).toEqual(NEED_FROM);
    expect(await E.course_update.validate({ slug: "clinic-owners", from: { status: "coming" }, status: "live" }, claude(admin))).toEqual(NEED_FROM);
    expect(await E.course_update.validate({ slug: "clinic-owners", from, status: "live", title: "New" }, claude(admin))).toEqual({
      ok: false,
      error: "from must include the current value of: title.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from: { ...from, bogus: 1 }, status: "live" }, claude(admin))).toEqual({
      ok: false,
      error: "Unknown field in from: bogus.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from: { ...from, overview: "An overview." }, overview: "New." }, claude(admin))).toEqual({
      ok: false,
      error: "This edit doesn't change the status or price, so it doesn't need approval.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from: { status: "live", priceCents: 19900 }, status: "draft" }, claude(admin))).toEqual(CHANGED);
    expect(
      await E.course_update.validate({ slug: "clinic-owners", from: { ...from, title: "Old Title" }, status: "live", title: "New" }, claude(admin)),
    ).toEqual(CHANGED);
    expect(await E.course_update.validate({ slug: "clinic-owners", from, status: "live", priceCents: null }, claude(admin))).toEqual({
      ok: false,
      error: "Clinic Owner: Set a price before making the course live.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from, bogus: 1, status: "live" }, claude(admin))).toEqual({ ok: false, error: "Unknown field: bogus." });
    const input = { slug: "clinic-owners", from: { ...from, title: "Clinic Owners Course", sort: 10 }, status: "live", priceCents: 24900, title: "New Title", sort: 10 };
    const v = await E.course_update.validate(input, claude(admin));
    expect(v).toEqual({
      ok: true,
      summary: 'Update the course "Clinic Owners Course" (clinic-owners): status coming → live, price $199.00 → $249.00, title "Clinic Owners Course" → "New Title".',
    });
    expect(await E.course_update.validate(input, claude(admin))).toEqual(v);
    expect(await E.course_update.run(input, claude(admin))).toEqual({ ok: true, message: "Saved Clinic Owner. It is live and for sale." });
    expect(await course("clinic-owners")).toMatchObject({ title: "New Title", status: "live", price_cents: 24900 });
  });

  it("learner_enroll: refuses without mail; summaries for new, invited and active accounts; refuses disabled and already enrolled", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    await seedCourse("future-course", { title: "Future Course" });
    const input = { course: "clinic-owners", name: "Lee Learner", email: " Lee@Example.test ", expect: "new" };
    expect(await E.learner_enroll.validate(input, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    mail.providers = ["Fake"];
    const { expect: _e, ...noExpect } = input;
    expect(await E.learner_enroll.validate(noExpect, claude(admin))).toEqual({ ok: false, error: 'expect must be "new", "invited" or "active".' });
    expect(await E.learner_enroll.validate({ ...input, expect: "active" }, claude(admin))).toEqual(CHANGED);
    expect(await E.learner_enroll.validate(input, claude(admin))).toEqual({
      ok: true,
      summary: "Enroll Lee Learner (lee@example.test) in the Clinic Owners Course. A learner account will be created and emailed a setup link.",
    });
    expect(await E.learner_enroll.validate({ ...input, course: "future-course" }, claude(admin))).toEqual({
      ok: false,
      error: "The Future Course has no course file on the site yet, so no one can be enrolled.",
    });
    expect(await E.learner_enroll.validate({ ...input, course: "nope" }, claude(admin))).toEqual({ ok: false, error: "Course not found." });
    expect(await E.learner_enroll.validate({ ...input, email: "nope" }, claude(admin))).toEqual({ ok: false, error: 'Enter a name and a valid email (received "nope").' });
    await makeMember({ name: "Ivy", email: "ivy@example.test", status: "invited" });
    expect(await E.learner_enroll.validate({ ...input, email: "ivy@example.test" }, claude(admin))).toEqual(CHANGED);
    expect(await E.learner_enroll.validate({ ...input, email: "ivy@example.test", expect: "invited" }, claude(admin))).toEqual({
      ok: true,
      summary: "Enroll Lee Learner (ivy@example.test) in the Clinic Owners Course. They have an account (Ivy, member) that isn't set up yet, so they will be emailed a new setup link.",
    });
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    expect(await E.learner_enroll.validate({ ...input, email: "mo@example.test", expect: "active" }, claude(admin))).toEqual({
      ok: true,
      summary: "Enroll Lee Learner (mo@example.test) in the Clinic Owners Course. They already have an account (Mo, member) and will be emailed.",
    });
    await sql()`insert into course_enrollments (member_id, course, source) values (${mo.id}, 'clinic-owners', 'admin')`;
    expect(await E.learner_enroll.validate({ ...input, email: "mo@example.test", expect: "active" }, claude(admin))).toEqual({
      ok: false,
      error: "Mo is already enrolled in the Clinic Owners Course.",
    });
    await makeMember({ name: "Dee", email: "dee@example.test", status: "disabled" });
    expect(await E.learner_enroll.validate({ ...input, email: "dee@example.test", expect: "active" }, claude(admin))).toEqual({
      ok: false,
      error: "Dee's account is disabled. Enable them first.",
    });
  });

  it("learner_enroll run: emailed → the setup email went by mail only; a failed send says so honestly; never a link", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const r = await E.learner_enroll.run({ course: "clinic-owners", name: "Lee", email: "lee@example.test", expect: "new" }, claude(admin));
    expect(r).toEqual({
      ok: true,
      message: "Enrolled Lee in the Clinic Owners Course and emailed a setup link to lee@example.test.",
      data: { memberId: expect.any(String), emailed: true, invited: true },
    });
    noLink(r);
    expect(mail.sent.map((m) => m.to)).toEqual(["lee@example.test"]);
    expect(mail.sent[0].text).toMatch(/token=/);
    mail.sendOk = false;
    const r2 = await E.learner_enroll.run({ course: "clinic-owners", name: "Kim", email: "kim@example.test", expect: "new" }, claude(admin));
    expect(r2).toEqual({
      ok: true,
      message: "Enrolled Kim, but the setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.",
      data: { memberId: expect.any(String), emailed: false, invited: true },
    });
    noLink(r2);
    expect((await audits()).map((a) => [a.channel, a.entity, a.entity_id === null, a.action, a.detail])).toEqual([
      ["claude", "learner", true, "enroll_started", "clinic-owners: lee@example.test"],
      ["claude", "learner", false, "enrolled", "clinic-owners: new account, emailed"],
      ["claude", "learner", true, "enroll_started", "clinic-owners: kim@example.test"],
      ["claude", "learner", false, "enrolled", "clinic-owners: new account, link only"],
    ]);
  });

  it("price_item_save / price_item_delete: summaries, no-op refused, strict input", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await E.price_item_save.validate({ category: "rapid-kits", name: " Cup 20 ", sl1Cents: 1500, onlineCents: 2000 }, claude(admin))).toEqual({
      ok: true,
      summary: 'Add the CPP price item "Cup 20" to Rapid test kits: Service Level 1 price $15.00, Online sale price $20.00; sort 100; active.',
    });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1250, active: true }, sl1Cents: 1300, active: false }, claude(admin))).toEqual({
      ok: true,
      summary: `Update the CPP price item #${id} "Cup 12" (Rapid test kits): Service Level 1 price $12.50 → $13.00, active true → false.`,
    });
    expect(await E.price_item_save.validate({ id, sl1Cents: 1300 }, claude(admin))).toEqual({ ok: false, error: "from must include the current value of: sl1Cents." });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1250 }, sl1Cents: 1300, sku: "X" }, claude(admin))).toEqual({
      ok: false,
      error: "from must include the current value of: sku.",
    });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1250, bogus: 1 }, sl1Cents: 1300 }, claude(admin))).toEqual({
      ok: false,
      error: "Unknown field in from: bogus.",
    });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1200 }, sl1Cents: 1300 }, claude(admin))).toEqual(CHANGED);
    expect(await E.price_item_save.validate({ category: "readers", name: "R", from: {} }, claude(admin))).toEqual({ ok: false, error: "from is only for updating an item." });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1250 }, sl1Cents: 1250 }, claude(admin))).toEqual({
      ok: false,
      error: 'Nothing to change: "Cup 12" already says that.',
    });
    expect(await E.price_item_save.validate({ id, from: { sl1Cents: 1250 }, sl1Cents: 12.5 }, claude(admin))).toEqual({
      ok: false,
      error: "sl1Cents must be a whole number of cents, or null.",
    });
    expect(await E.price_item_save.validate({ name: "X" }, claude(admin))).toEqual({ ok: false, error: "category and name are required to add an item." });
    expect(await E.price_item_save.validate({ id: "999", from: { name: "Y" }, name: "X" }, claude(admin))).toEqual({ ok: false, error: "Price item not found." });
    expect(await E.price_item_delete.validate({ id }, claude(admin))).toEqual({ ok: true, summary: `Delete the CPP price item #${id} "Cup 12" (Rapid test kits).` });
    expect(await E.price_item_delete.validate({ id: "999" }, claude(admin))).toEqual({ ok: false, error: "Price item not found." });
    expect((await E.price_item_save.run({ category: "readers", name: "Reader" }, claude(admin))).ok).toBe(true);
  });

  it("settings_notify / settings_qt_pricing: summaries and no-op refusals", async () => {
    const admin = await makeAdmin();
    await setNotifyEmails(web(admin), ["ops@example.test"]);
    const nf = { emails: ["ops@example.test"] };
    expect(await E.settings_notify.validate({ emails: ["A@example.test", "b@example.test", "a@example.test"], from: nf }, claude(admin))).toEqual({
      ok: true,
      summary: "Change who gets new website lead emails: ops@example.test → a@example.test, b@example.test.",
    });
    expect(await E.settings_notify.validate({ emails: ["a@example.test"] }, claude(admin))).toEqual({
      ok: false,
      error: "from must be the current list: { emails: [...] }.",
    });
    expect(await E.settings_notify.validate({ emails: ["a@example.test"], from: { emails: ["x@example.test"] } }, claude(admin))).toEqual(CHANGED);
    expect(await E.settings_notify.validate({ emails: ["OPS@example.test"], from: nf }, claude(admin))).toEqual({
      ok: false,
      error: "Nothing to change: new leads already go to ops@example.test.",
    });
    expect(await E.settings_notify.validate({ emails: "a@example.test", from: nf }, claude(admin))).toEqual({ ok: false, error: "emails must be a list of email addresses." });
    const qt = { shippingCents: 3900, shipping2DayCents: 2500, shippingGroundCents: 1500, proctorNonObservedCents: 3000, proctorObservedCents: 6000 };
    expect(await E.settings_qt_pricing.validate({ ...qt, from: qt }, claude(admin))).toEqual({ ok: false, error: "Nothing to change: Quick Test pricing already says that." });
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: 4000, proctorObservedCents: 6500, from: qt }, claude(admin))).toEqual({
      ok: true,
      summary: "Set Quick Test pricing: overnight shipping $39.00 → $40.00, proctor, observed $60.00 → $65.00.",
    });
    const QT_FROM = { ok: false, error: "from must be the current Quick Test prices: all five *Cents fields." };
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: 4000 }, claude(admin))).toEqual(QT_FROM);
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: 4000, from: { shippingCents: 3900 } }, claude(admin))).toEqual(QT_FROM);
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: 4000, from: { ...qt, shippingCents: 3800 } }, claude(admin))).toEqual(CHANGED);
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: "40", from: qt }, claude(admin))).toEqual({
      ok: false,
      error: "shippingCents must be a whole number of cents from 0 to 10000000.",
    });
  });
});

describe("catalog executors re-check inside the write", () => {
  // Wrappers change the database right after the real validate passes, then the approval runs.
  const race: { after?: () => Promise<unknown> } = {};
  const wrap = (e: Executor): Executor => ({
    async validate(input, ctx) {
      const v = await e.validate(input, ctx);
      if (race.after) await race.after();
      return v;
    },
    run: e.run,
  });
  for (const [k, e] of Object.entries(catalogExecutors)) registerExecutor(`t7b_${k}`, wrap(e));
  beforeEach(() => void (race.after = undefined));

  async function approve(tool: string, input: unknown, admin: Member, change: () => Promise<unknown>) {
    const p = await proposeAction(claude(admin), `t7b_${tool}`, input);
    expect(p.ok).toBe(true);
    race.after = change;
    const r = await decidePending(p.ok ? p.data!.id : "", admin, "approve");
    race.after = undefined;
    return r;
  }
  const stored = async () => (await sql()<{ result: string | null }[]>`select result from admin_pending_actions order by created_at desc limit 1`)[0].result;

  it("course_update: the status changed after validate → fails, nothing saved", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const r = await approve("course_update", { slug: "clinic-owners", from: { status: "coming", priceCents: 19900 }, status: "live" }, admin, () =>
      sql()`update courses set status = 'draft' where slug = 'clinic-owners'`,
    );
    expect(r).toEqual(CHANGED);
    expect((await course("clinic-owners")).status).toBe("draft");
    expect(await audits()).toEqual([]);
  });

  it("course_update: a non-gating field moved to a third value after validate → fails, nothing saved", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const input = { slug: "clinic-owners", from: { status: "coming", priceCents: 19900, title: "Clinic Owners Course" }, status: "live", title: "New Title" };
    const r = await approve("course_update", input, admin, () => sql()`update courses set title = 'Someone Else' where slug = 'clinic-owners'`);
    expect(r).toEqual(CHANGED);
    expect(await course("clinic-owners")).toMatchObject({ title: "Someone Else", status: "coming" });
    expect(await audits()).toEqual([]);
  });

  it("course_update: the price was cleared after validate → fails", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const r = await approve("course_update", { slug: "clinic-owners", from: { status: "coming", priceCents: 19900 }, status: "live" }, admin, () =>
      sql()`update courses set price_cents = null where slug = 'clinic-owners'`,
    );
    expect(r.ok).toBe(false);
    expect((await course("clinic-owners")).status).toBe("coming");
  });

  it("learner_enroll: mail switched off after validate → refused, no account", async () => {
    mail.providers = ["Fake"];
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Lee", email: "lee@example.test", expect: "new" }, admin, async () => void (mail.providers = []));
    expect(r).toEqual({ ok: false, error: NO_MAIL });
    expect((await sql()`select 1 from members where email = 'lee@example.test'`).length).toBe(0);
  });

  it("learner_enroll: enrolled by someone else after validate → fails, no email", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Mo", email: "mo@example.test", expect: "active" }, admin, () =>
      sql()`insert into course_enrollments (member_id, course, source) values (${mo.id}, 'clinic-owners', 'admin')`,
    );
    expect(r).toEqual({ ok: false, error: "Mo is already enrolled in the Clinic Owners Course." });
    expect(mail.sent).toEqual([]);
  });

  it("learner_enroll approved end to end with a failed send: the stored result has no link", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = false;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Lee", email: "lee@example.test", expect: "new" }, admin, async () => {});
    expect(r.ok).toBe(true);
    noLink(r);
    expect(await stored()).not.toMatch(/token=|https?:/);
  });

  it("price_item_save: set to the same value after validate → fails", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(
      await approve("price_item_save", { id, from: { sl1Cents: 1250 }, sl1Cents: 1300 }, admin, () => sql()`update cpp_price_items set sl1_cents = 1300 where id = ${id}`),
    ).toEqual(CHANGED);
    expect(await audits()).toEqual([]);
  });

  it("price_item_save: a third value on a field being changed → fails, nothing saved", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(
      await approve("price_item_save", { id, from: { sku: null }, sku: "SKU-B" }, admin, () => sql()`update cpp_price_items set sku = 'SKU-C' where id = ${id}`),
    ).toEqual(CHANGED);
    expect((await sql()<{ sku: string }[]>`select sku from cpp_price_items where id = ${id}`)[0].sku).toBe("SKU-C");
    expect(await audits()).toEqual([]);
  });

  it("price_item_save: deleted after validate → fails", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await approve("price_item_save", { id, from: { sl1Cents: 1250 }, sl1Cents: 1400 }, admin, () => sql()`delete from cpp_price_items where id = ${id}`)).toEqual({
      ok: false,
      error: "Price item not found.",
    });
    expect(await audits()).toEqual([]);
  });

  it("price_item_delete: deleted after validate → fails", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await approve("price_item_delete", { id }, admin, () => sql()`delete from cpp_price_items where id = ${id}`)).toEqual({
      ok: false,
      error: "Price item not found.",
    });
  });

  const setting = async (k: string) => (await sql()<{ value: string }[]>`select value from site_settings where key = ${k}`)[0]?.value ?? null;

  it("settings_notify: set to the same value after validate → fails", async () => {
    const admin = await makeAdmin();
    const r = await approve("settings_notify", { emails: ["a@example.test"], from: { emails: await notifySnapshot() } }, admin, () =>
      sql()`insert into site_settings (key, value) values ('lead_notify_emails', 'a@example.test')`,
    );
    expect(r).toEqual(CHANGED);
    expect(await audits()).toEqual([]);
  });

  it("settings_notify: a third value (row absent before) after validate → fails, nothing written", async () => {
    const admin = await makeAdmin();
    const r = await approve("settings_notify", { emails: ["a@example.test"], from: { emails: await notifySnapshot() } }, admin, () =>
      sql()`insert into site_settings (key, value) values ('lead_notify_emails', 'c@example.test')`,
    );
    expect(r).toEqual(CHANGED);
    expect(await setting("lead_notify_emails")).toBe("c@example.test");
    expect(await audits()).toEqual([]);
  });

  it("settings_qt_pricing: set to the same value after validate → fails", async () => {
    const admin = await makeAdmin();
    const from = await qtSnapshot();
    const qt = { ...from, shippingCents: 4000 };
    const r = await approve("settings_qt_pricing", { ...qt, from }, admin, () =>
      sql()`insert into site_settings (key, value) values ('quick_test_pricing', ${JSON.stringify(qt)})`,
    );
    expect(r).toEqual(CHANGED);
    expect(await audits()).toEqual([]);
  });

  it("settings_qt_pricing: a third value (row absent before) after validate → fails, nothing written", async () => {
    const admin = await makeAdmin();
    const from = await qtSnapshot();
    const third = JSON.stringify({ ...from, shippingCents: 4500 });
    const r = await approve("settings_qt_pricing", { ...from, shippingCents: 4000, from }, admin, () =>
      sql()`insert into site_settings (key, value) values ('quick_test_pricing', ${third})`,
    );
    expect(r).toEqual(CHANGED);
    expect(await setting("quick_test_pricing")).toBe(third);
    expect(await audits()).toEqual([]);
  });

  it("learner_enroll: new → an account appeared after validate → fails, no write and no email", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Lee", email: "lee@example.test", expect: "new" }, admin, () =>
      makeMember({ name: "Lee", email: "lee@example.test", status: "invited" }),
    );
    expect(r).toEqual(CHANGED);
    expect(mail.sent).toEqual([]);
    expect((await sql()`select 1 from course_enrollments`).length).toBe(0);
    expect(await audits()).toEqual([]);
  });

  it("learner_enroll: active → invited after validate → fails, no write and no email", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    const r2 = await approve("learner_enroll", { course: "clinic-owners", name: "Mo", email: "mo@example.test", expect: "active" }, admin, () =>
      sql()`update members set status = 'invited' where id = ${mo.id}`,
    );
    expect(r2).toEqual(CHANGED);
    expect(mail.sent).toEqual([]);
    expect((await sql()`select 1 from course_enrollments`).length).toBe(0);
    expect(await audits()).toEqual([]);
  });

});

describe("learner enrollment: lock and audit", () => {
  it("strict: expect is re-checked right before grantCourse", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    await makeMember({ name: "Mo", email: "mo@example.test" });
    expect(await enrollLearner(claude(admin), { course: "clinic-owners", name: "Mo", email: "mo@example.test" }, { strict: true, expect: "new" })).toEqual(CHANGED);
    expect(mail.sent).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("two concurrent enroll runs for the same email: exactly one enrolls and emails", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    await makeMember({ name: "Mo", email: "mo@example.test" });
    const input = { course: "clinic-owners", name: "Mo", email: "mo@example.test", expect: "active" };
    const rs = await Promise.all([E.learner_enroll.run(input, claude(admin)), E.learner_enroll.run(input, claude(admin))]);
    expect(rs.filter((r) => r.ok).length).toBe(1);
    expect(rs.find((r) => !r.ok)).toEqual({ ok: false, error: "Mo is already enrolled in the Clinic Owners Course." });
    expect(mail.sent.length).toBe(1);
    expect((await sql()`select 1 from course_enrollments`).length).toBe(1);
  });

  it("a failure inside grantCourse still leaves enroll_started and enroll_failed (claude and web)", async () => {
    mail.providers = ["Fake"];
    mail.throwOnSend = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    await expect(E.learner_enroll.run({ course: "clinic-owners", name: "Lee", email: "lee@example.test", expect: "new" }, claude(admin))).rejects.toThrow();
    // grantCourse created the account before the send threw; the failure row points at it.
    const [lee] = await sql()<{ id: string }[]>`select id from members where email = 'lee@example.test'`;
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    await expect(enrollLearner(web(admin), { course: "clinic-owners", name: "Mo", email: "mo@example.test" })).rejects.toThrow();
    expect((await audits()).map((a) => [a.channel, a.entity, a.entity_id, a.action, a.detail])).toEqual([
      ["claude", "learner", null, "enroll_started", "clinic-owners: lee@example.test"],
      ["claude", "learner", lee.id, "enroll_failed", "clinic-owners: lee@example.test"],
      ["web", "learner", mo.id, "enroll_started", "clinic-owners: mo@example.test"],
      ["web", "learner", mo.id, "enroll_failed", "clinic-owners: mo@example.test"],
    ]);
  });
});

describe("snapshot readers for building from / expect", () => {
  it("return the values validate compares against", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const id = await seedItem();
    expect(await courseSnapshot("clinic-owners")).toEqual({
      title: "Clinic Owners Course", short: "Clinic Owner", type: "position", status: "coming", overview: "An overview.", forWho: "Owners",
      priceCents: 19900, pages: null, sort: 10, cppIncluded: false, cppDiscountPct: 50,
    });
    expect(await courseSnapshot("nope")).toBeNull();
    expect(await priceItemSnapshot(id)).toMatchObject({ category: "rapid-kits", name: "Cup 12", sl1Cents: 1250, sku: null, sort: 100, active: true });
    expect(await priceItemSnapshot("999")).toBeNull();
    expect(await notifySnapshot()).toEqual(expect.any(Array));
    await setNotifyEmails(web(admin), ["b@example.test", "a@example.test"]);
    expect(await notifySnapshot()).toEqual(["b@example.test", "a@example.test"]);
    expect(Object.keys(await qtSnapshot())).toEqual(["shippingCents", "shipping2DayCents", "shippingGroundCents", "proctorNonObservedCents", "proctorObservedCents"]);
    expect(await enrollState("Nobody@example.test")).toBe("new");
    await makeMember({ name: "Ivy", email: "ivy@example.test", status: "invited" });
    await makeMember({ name: "Mo", email: "mo@example.test" });
    await makeMember({ name: "Dee", email: "dee@example.test", status: "disabled" });
    expect([await enrollState("IVY@example.test"), await enrollState("mo@example.test"), await enrollState("dee@example.test")]).toEqual(["invited", "active", "disabled"]);
    // A snapshot passed straight back as from is accepted.
    const from = await courseSnapshot("clinic-owners");
    expect((await E.course_update.validate({ slug: "clinic-owners", from, status: "draft" }, claude(admin))).ok).toBe(true);
  });
});
