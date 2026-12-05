import { beforeEach, describe, expect, it, vi } from "vitest";

// lib/mail is replaced with an in-memory fake: nothing can reach a mail provider, and a test can
// pretend mail is set up (providers non-empty) to exercise learner_enroll.
const mail = vi.hoisted(() => ({
  providers: [] as string[],
  sendOk: false,
  sent: [] as { to: string; subject: string; text: string }[],
}));
vi.mock("@/lib/mail", async (orig) => {
  const real = await orig<typeof import("@/lib/mail")>();
  return {
    ...real,
    mailProviders: () => [...mail.providers],
    sendMail: async (to: string | string[], subject: string, _html: string, text: string) => {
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
  mail.sent = [];
});

const claude = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });
const web = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "web", ip: "10.0.0.1" });
const E = catalogExecutors;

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
    expect(await updateCourse(claude(admin), "clinic-owners", { status: "live" }, { expect: { status: "draft", priceCents: 19900 } })).toEqual({
      ok: false,
      error: "Clinic Owner's status or price changed since this was proposed (now coming, $199.00). Ask Claude to propose it again.",
    });
    expect((await course("clinic-owners")).status).toBe("coming");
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
    expect(await E.course_update.validate({ slug: "clinic-owners", status: "live" }, claude(admin))).toEqual({
      ok: false,
      error: "from must be the course's current { status, priceCents }.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from, overview: "New." }, claude(admin))).toEqual({
      ok: false,
      error: "This edit doesn't change the status or price, so it doesn't need approval.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from: { status: "live", priceCents: 19900 }, status: "draft" }, claude(admin))).toEqual({
      ok: false,
      error: "Clinic Owner's status or price isn't what was given (now coming, $199.00). Read the course again.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from, status: "live", priceCents: null }, claude(admin))).toEqual({
      ok: false,
      error: "Clinic Owner: Set a price before making the course live.",
    });
    expect(await E.course_update.validate({ slug: "clinic-owners", from, bogus: 1, status: "live" }, claude(admin))).toEqual({ ok: false, error: "Unknown field: bogus." });
    const input = { slug: "clinic-owners", from, status: "live", priceCents: 24900, title: "New Title" };
    const v = await E.course_update.validate(input, claude(admin));
    expect(v).toEqual({ ok: true, summary: 'Update the course "Clinic Owners Course" (clinic-owners): status coming → live, price $199.00 → $249.00, title.' });
    expect(await E.course_update.validate(input, claude(admin))).toEqual(v);
    expect(await E.course_update.run(input, claude(admin))).toEqual({ ok: true, message: "Saved Clinic Owner. It is live and for sale." });
    expect(await course("clinic-owners")).toMatchObject({ title: "New Title", status: "live", price_cents: 24900 });
  });

  it("learner_enroll: refuses without mail; summaries for new, invited and active accounts; refuses disabled and already enrolled", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    await seedCourse("future-course", { title: "Future Course" });
    const input = { course: "clinic-owners", name: "Lee Learner", email: " Lee@Example.test " };
    expect(await E.learner_enroll.validate(input, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    mail.providers = ["Fake"];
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
    expect(await E.learner_enroll.validate({ ...input, email: "ivy@example.test" }, claude(admin))).toEqual({
      ok: true,
      summary: "Enroll Lee Learner (ivy@example.test) in the Clinic Owners Course. They have an account (Ivy, member) that isn't set up yet, so they will be emailed a new setup link.",
    });
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    expect(await E.learner_enroll.validate({ ...input, email: "mo@example.test" }, claude(admin))).toEqual({
      ok: true,
      summary: "Enroll Lee Learner (mo@example.test) in the Clinic Owners Course. They already have an account (Mo, member) and will be emailed.",
    });
    await sql()`insert into course_enrollments (member_id, course, source) values (${mo.id}, 'clinic-owners', 'admin')`;
    expect(await E.learner_enroll.validate({ ...input, email: "mo@example.test" }, claude(admin))).toEqual({
      ok: false,
      error: "Mo is already enrolled in the Clinic Owners Course.",
    });
    await makeMember({ name: "Dee", email: "dee@example.test", status: "disabled" });
    expect(await E.learner_enroll.validate({ ...input, email: "dee@example.test" }, claude(admin))).toEqual({
      ok: false,
      error: "Dee's account is disabled. Enable them first.",
    });
  });

  it("learner_enroll run: emailed → the setup email went by mail only; a failed send says so honestly; never a link", async () => {
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const r = await E.learner_enroll.run({ course: "clinic-owners", name: "Lee", email: "lee@example.test" }, claude(admin));
    expect(r).toEqual({
      ok: true,
      message: "Enrolled Lee in the Clinic Owners Course and emailed a setup link to lee@example.test.",
      data: { memberId: expect.any(String), emailed: true, invited: true },
    });
    noLink(r);
    expect(mail.sent.map((m) => m.to)).toEqual(["lee@example.test"]);
    expect(mail.sent[0].text).toMatch(/token=/);
    mail.sendOk = false;
    const r2 = await E.learner_enroll.run({ course: "clinic-owners", name: "Kim", email: "kim@example.test" }, claude(admin));
    expect(r2).toEqual({
      ok: true,
      message: "Enrolled Kim, but the setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.",
      data: { memberId: expect.any(String), emailed: false, invited: true },
    });
    noLink(r2);
    expect((await audits()).map((a) => [a.channel, a.entity, a.action, a.detail])).toEqual([
      ["claude", "learner", "enrolled", "clinic-owners: new account, emailed"],
      ["claude", "learner", "enrolled", "clinic-owners: new account, link only"],
    ]);
  });

  it("price_item_save / price_item_delete: summaries, no-op refused, strict input", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await E.price_item_save.validate({ category: "rapid-kits", name: " Cup 20 ", sl1Cents: 1500, onlineCents: 2000 }, claude(admin))).toEqual({
      ok: true,
      summary: 'Add the CPP price item "Cup 20" to Rapid test kits: Service Level 1 price $15.00, Online sale price $20.00; sort 100; active.',
    });
    expect(await E.price_item_save.validate({ id, sl1Cents: 1300, active: false }, claude(admin))).toEqual({
      ok: true,
      summary: `Update the CPP price item #${id} "Cup 12" (Rapid test kits): Service Level 1 price $12.50 → $13.00, active true → false.`,
    });
    expect(await E.price_item_save.validate({ id, sl1Cents: 1250 }, claude(admin))).toEqual({ ok: false, error: 'Nothing to change: "Cup 12" already says that.' });
    expect(await E.price_item_save.validate({ id, sl1Cents: 12.5 }, claude(admin))).toEqual({ ok: false, error: "sl1Cents must be a whole number of cents, or null." });
    expect(await E.price_item_save.validate({ name: "X" }, claude(admin))).toEqual({ ok: false, error: "category and name are required to add an item." });
    expect(await E.price_item_save.validate({ id: "999", name: "X" }, claude(admin))).toEqual({ ok: false, error: "Price item not found." });
    expect(await E.price_item_delete.validate({ id }, claude(admin))).toEqual({ ok: true, summary: `Delete the CPP price item #${id} "Cup 12" (Rapid test kits).` });
    expect(await E.price_item_delete.validate({ id: "999" }, claude(admin))).toEqual({ ok: false, error: "Price item not found." });
    expect((await E.price_item_save.run({ category: "readers", name: "Reader" }, claude(admin))).ok).toBe(true);
  });

  it("settings_notify / settings_qt_pricing: summaries and no-op refusals", async () => {
    const admin = await makeAdmin();
    await setNotifyEmails(web(admin), ["ops@example.test"]);
    expect(await E.settings_notify.validate({ emails: ["A@example.test", "b@example.test", "a@example.test"] }, claude(admin))).toEqual({
      ok: true,
      summary: "Email new website leads to a@example.test, b@example.test (now ops@example.test).",
    });
    expect(await E.settings_notify.validate({ emails: ["OPS@example.test"] }, claude(admin))).toEqual({
      ok: false,
      error: "Nothing to change: new leads already go to ops@example.test.",
    });
    expect(await E.settings_notify.validate({ emails: "a@example.test" }, claude(admin))).toEqual({ ok: false, error: "emails must be a list of email addresses." });
    const qt = { shippingCents: 3900, shipping2DayCents: 2500, shippingGroundCents: 1500, proctorNonObservedCents: 3000, proctorObservedCents: 6000 };
    expect(await E.settings_qt_pricing.validate(qt, claude(admin))).toEqual({ ok: false, error: "Nothing to change: Quick Test pricing already says that." });
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: 4000 }, claude(admin))).toEqual({
      ok: true,
      summary:
        "Set Quick Test pricing: overnight shipping $40.00 (now $39.00), 2-day shipping $25.00 (now $25.00), ground shipping $15.00 (now $15.00), proctor, non-observed $30.00 (now $30.00), proctor, observed $60.00 (now $60.00).",
    });
    expect(await E.settings_qt_pricing.validate({ ...qt, shippingCents: "40" }, claude(admin))).toEqual({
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
    expect(r).toEqual({
      ok: false,
      error: "Clinic Owner's status or price changed since this was proposed (now draft, $199.00). Ask Claude to propose it again.",
    });
    expect((await course("clinic-owners")).status).toBe("draft");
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
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Lee", email: "lee@example.test" }, admin, async () => void (mail.providers = []));
    expect(r).toEqual({ ok: false, error: NO_MAIL });
    expect((await sql()`select 1 from members where email = 'lee@example.test'`).length).toBe(0);
  });

  it("learner_enroll: enrolled by someone else after validate → fails, no email", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    await seedCourse("clinic-owners");
    const mo = await makeMember({ name: "Mo", email: "mo@example.test" });
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Mo", email: "mo@example.test" }, admin, () =>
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
    const r = await approve("learner_enroll", { course: "clinic-owners", name: "Lee", email: "lee@example.test" }, admin, async () => {});
    expect(r.ok).toBe(true);
    noLink(r);
    expect(await stored()).not.toMatch(/token=|https?:/);
  });

  it("price_item_save: deleted or set to the same values after validate → fails", async () => {
    const admin = await makeAdmin();
    const id = await seedItem();
    expect(await approve("price_item_save", { id, sl1Cents: 1300 }, admin, () => sql()`update cpp_price_items set sl1_cents = 1300 where id = ${id}`)).toEqual({
      ok: false,
      error: "Already set; nothing to change.",
    });
    expect(await approve("price_item_save", { id, sl1Cents: 1400 }, admin, () => sql()`delete from cpp_price_items where id = ${id}`)).toEqual({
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

  it("settings: set to the same values after validate → fails", async () => {
    const admin = await makeAdmin();
    expect(
      await approve("settings_notify", { emails: ["a@example.test"] }, admin, () =>
        sql()`insert into site_settings (key, value) values ('lead_notify_emails', 'a@example.test')`,
      ),
    ).toEqual({ ok: false, error: "Already set; nothing to change." });
    const qt = { shippingCents: 4000, shipping2DayCents: 2500, shippingGroundCents: 1500, proctorNonObservedCents: 3000, proctorObservedCents: 6000 };
    expect(
      await approve("settings_qt_pricing", qt, admin, () =>
        sql()`insert into site_settings (key, value) values ('quick_test_pricing', ${JSON.stringify(qt)})`,
      ),
    ).toEqual({ ok: false, error: "Already set; nothing to change." });
    expect(await audits()).toEqual([]);
  });
});
