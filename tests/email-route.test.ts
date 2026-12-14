import { beforeEach, describe, expect, it, vi } from "vitest";

// Characterization tests for POST /api/admin/email: pin today's web behavior (flash text and kind,
// redirects, campaign rows, the send claim) so the move to lib/admin/campaigns.ts and
// lib/admin/campaignSend.ts can't change it. No mail provider is configured, so nothing is sent.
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
import { POST } from "@/app/api/admin/email/route";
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

async function post(body: Record<string, string> | FormData) {
  const isForm = body instanceof FormData;
  const res = await POST(
    new Request(`${SITE}/api/admin/email`, {
      method: "POST",
      headers: isForm
        ? { host: "labb.test", "cf-connecting-ip": IP }
        : { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": IP },
      body: isForm ? body : new URLSearchParams(body).toString(),
    }),
  );
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.pathname + loc.search;
}

const flash = () => {
  const raw = scope.cookies.get("labb_flash");
  return raw ? (JSON.parse(raw) as { msg: string; link?: string; kind: string }) : null;
};

type Row = { id: string; audience: string; subject: string; preheader: string; html: string; wrap: boolean; status: string; recipients: number; sent: number; failed: number; error: string | null; created_by: string | null; sent_by: string | null; sent_at: Date | null };
const campaigns = () => sql()<Row[]>`select * from email_campaigns order by created_at, id`;
const campaign = async (id: string) => (await sql()<Row[]>`select * from email_campaigns where id = ${id}`)[0];
const audits = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events order by id`;

async function setup() {
  const admin = await makeAdmin({ name: "Ann Admin" });
  await signIn(admin);
  return { admin };
}

async function draft(adminId: string, over: Partial<Row> = {}) {
  const [r] = await sql()<{ id: string }[]>`
    insert into email_campaigns (audience, subject, preheader, html, wrap, created_by, status)
    values (${over.audience ?? "cpp"}, ${over.subject ?? "Spring update"}, ${over.preheader ?? "News"}, ${over.html ?? "<p>Hello</p>"},
      ${over.wrap ?? true}, ${adminId}, ${over.status ?? "draft"}) returning id`;
  return r.id;
}

const SAVE = { action: "save", audience: "cpp", subject: "Spring update", preheader: "What's new", html: "<p>Hello</p>", wrap: "on" };

describe("POST /api/admin/email: save", () => {
  it("new draft: stored, flashed, redirected to its page", async () => {
    const { admin } = await setup();
    const to = await post(SAVE);
    const [c] = await campaigns();
    expect(to).toBe(`/admin/email/${c.id}`);
    expect(flash()).toMatchObject({ msg: "Draft saved. Check the preview, send yourself a test, then send it.", kind: "ok" });
    expect(c).toMatchObject({ audience: "cpp", subject: "Spring update", preheader: "What's new", html: "<p>Hello</p>", wrap: true, status: "draft", created_by: admin.id });
  });

  it("validation errors in order, back to the list or the draft", async () => {
    await setup();
    expect(await post({ ...SAVE, audience: "everyone" })).toBe("/admin/email");
    expect(flash()).toMatchObject({ msg: "Choose who gets the email.", kind: "error" });
    await post({ ...SAVE, subject: "" });
    expect(flash()!.msg).toBe("Enter a subject line.");
    await post({ ...SAVE, html: "   " });
    expect(flash()!.msg).toBe("Paste the email HTML or upload an .html file.");
    await post({ ...SAVE, html: "x".repeat(900_001) });
    expect(flash()!.msg).toBe("The email HTML is too large (900 KB max). Host images online instead of embedding them.");
    expect(await campaigns()).toEqual([]);
  });

  it("an uploaded .html file replaces the pasted html; a non-html file is refused", async () => {
    await setup();
    const fd = new FormData();
    for (const [k, v] of Object.entries(SAVE)) fd.set(k, v);
    fd.set("file", new File(["<p>From file</p>"], "news.html", { type: "text/html" }));
    await post(fd);
    expect((await campaigns())[0].html).toBe("<p>From file</p>");
    const bad = new FormData();
    for (const [k, v] of Object.entries(SAVE)) bad.set(k, v);
    bad.set("file", new File(["x"], "news.txt"));
    expect(await post(bad)).toBe("/admin/email");
    expect(flash()).toMatchObject({ msg: "Upload an .html file under 900 KB.", kind: "error" });
  });

  it("save takes main's lists (SEND_AUDIENCES); the old newsletter and guidebook lists are refused", async () => {
    await setup();
    for (const audience of ["priority", "employers", "delivery", "clinics", "fastest-labs", "clinics-all", "treatment", "corrections", "screening"]) {
      scope.cookies.delete("labb_flash");
      await post({ ...SAVE, audience, subject: `To ${audience}` });
      expect(flash(), audience).toMatchObject({ kind: "ok" });
    }
    for (const audience of ["newsletter", "sequences"]) {
      scope.cookies.delete("labb_flash");
      expect(await post({ ...SAVE, audience })).toBe("/admin/email");
      expect(flash()).toMatchObject({ msg: "Choose who gets the email.", kind: "error" });
    }
    expect(await sql()`select 1 from email_campaigns`).toHaveLength(9);
  });

  it("edit: a draft is updated (wrap off when unticked); a sent one or a bad id is refused", async () => {
    const { admin } = await setup();
    const id = await draft(admin.id);
    const { wrap: _w, ...noWrap } = SAVE;
    void _w;
    // Main changed: only SEND_AUDIENCES can be chosen, so the edit moves the draft to one of main's lists.
    expect(await post({ ...noWrap, id, subject: "Edited", audience: "clinics-all" })).toBe(`/admin/email/${id}`);
    expect(flash()).toMatchObject({ msg: "Draft saved.", kind: "ok" });
    expect(await campaign(id)).toMatchObject({ subject: "Edited", audience: "clinics-all", wrap: false, status: "draft" });
    const sent = await draft(admin.id, { status: "sent", subject: "Old" });
    expect(await post({ ...SAVE, id: sent })).toBe(`/admin/email/${sent}`);
    expect(flash()).toMatchObject({ msg: "Only drafts can be edited. Duplicate a sent email to reuse it.", kind: "error" });
    expect((await campaign(sent)).subject).toBe("Old");
    expect(await post({ ...SAVE, id: "nope" })).toBe("/admin/email/nope");
    expect(flash()!.msg).toBe("Only drafts can be edited. Duplicate a sent email to reuse it.");
  });
});

describe("POST /api/admin/email: actions on a campaign", () => {
  it("a missing campaign goes to the list with no flash; an unknown action goes back", async () => {
    const { admin } = await setup();
    expect(await post({ action: "test", id: "00000000-0000-4000-8000-000000000000", to: "a@b.test" })).toBe("/admin/email");
    expect(await post({ action: "delete", id: "nope" })).toBe("/admin/email");
    const id = await draft(admin.id);
    expect(await post({ action: "bogus", id })).toBe(`/admin/email/${id}`);
    expect(flash()).toBeNull();
  });

  it("test: a bad address is refused; with no mail set up it flashes the didn't-send error", async () => {
    const { admin } = await setup();
    const id = await draft(admin.id);
    expect(await post({ action: "test", id, to: "not-an-email" })).toBe(`/admin/email/${id}`);
    expect(flash()).toMatchObject({ msg: "Enter a valid email address for the test.", kind: "error" });
    expect(await post({ action: "test", id, to: "Someone@Elsewhere.test" })).toBe(`/admin/email/${id}`);
    expect(flash()).toMatchObject({ msg: "The test didn't send. Check the mail settings in Admin, Settings.", kind: "error" });
  });

  it("duplicate: copies any campaign into a new draft by this admin", async () => {
    const { admin } = await setup();
    const other = await makeAdmin();
    const sent = await draft(other.id, { status: "sent", subject: "Old news", wrap: false, audience: "newsletter" });
    const to = await post({ action: "duplicate", id: sent });
    const copy = (await campaigns()).find((c) => c.id !== sent)!;
    expect(to).toBe(`/admin/email/${copy.id}`);
    expect(flash()).toMatchObject({ msg: "Copied into a new draft.", kind: "ok" });
    expect(copy).toMatchObject({ subject: "Old news", wrap: false, audience: "newsletter", status: "draft", created_by: admin.id });
  });

  it("delete: a draft is deleted (to the list); a sent one is kept with an error", async () => {
    const { admin } = await setup();
    const sent = await draft(admin.id, { status: "sent" });
    expect(await post({ action: "delete", id: sent })).toBe(`/admin/email/${sent}`);
    expect(flash()).toMatchObject({ msg: "Sent emails are kept as a record and can't be deleted.", kind: "error" });
    const id = await draft(admin.id);
    expect(await post({ action: "delete", id })).toBe("/admin/email");
    expect(flash()).toMatchObject({ msg: "Draft deleted.", kind: "ok" });
    expect((await campaigns()).map((c) => c.id)).toEqual([sent]);
  });
});

describe("POST /api/admin/email: send", () => {
  it("unticked or a wrong count is refused with the current count", async () => {
    const { admin } = await setup();
    await makeMember({ email: "cpp1@example.test" });
    const id = await draft(admin.id);
    expect(await post({ action: "send", id, count: "1" })).toBe(`/admin/email/${id}`);
    expect(flash()).toMatchObject({ msg: "Tick the box to confirm sending to 1 people. If the number changed, check it and try again.", kind: "error" });
    await post({ action: "send", id, confirm: "on", count: "2" });
    expect(flash()!.msg).toBe("Tick the box to confirm sending to 1 people. If the number changed, check it and try again.");
    expect((await campaign(id)).status).toBe("draft");
  });

  it("an empty audience is refused", async () => {
    const { admin } = await setup();
    const id = await draft(admin.id, { audience: "newsletter" });
    await post({ action: "send", id, confirm: "on", count: "0" });
    expect(flash()).toMatchObject({ msg: "There's no one to send to.", kind: "error" });
    expect((await campaign(id)).status).toBe("draft");
  });

  it("one recipient with no mail set up: claimed, then marked failed with 'Nothing was sent'; a second send is refused", async () => {
    const { admin } = await setup();
    await makeMember({ email: "cpp1@example.test" });
    const id = await draft(admin.id);
    expect(await post({ action: "send", id, confirm: "on", count: "1" })).toBe(`/admin/email/${id}`);
    expect(flash()).toMatchObject({ msg: "Nothing was sent. Some messages failed. Check the mail settings.", kind: "error" });
    const c = await campaign(id);
    expect(c).toMatchObject({ status: "failed", recipients: 1, sent: 0, failed: 1, error: "Some messages failed. Check the mail settings.", sent_by: admin.id });
    expect(c.sent_at).not.toBeNull();
    // Not a draft any more, so it can't be claimed again.
    await post({ action: "send", id, confirm: "on", count: "1" });
    expect(flash()).toMatchObject({ msg: "This email was already sent.", kind: "error" });
  });

  it("auth: signed-out and non-admins go to login; cross-site goes to the list", async () => {
    const m = await makeMember();
    expect(await post(SAVE)).toBe("/login?next=/admin/email");
    await signIn(m);
    expect(await post(SAVE)).toBe("/login?next=/admin/email");
    await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test", "cf-connecting-ip": IP });
    expect(await post(SAVE)).toBe("/admin/email");
    expect(await campaigns()).toEqual([]);
  });
});

// Added with the refactor (not characterization): every web write adds one admin_events row.
describe("audit rows from the web", () => {
  it("save, edit, duplicate, delete, test and send each add one channel 'web' row; refusals add none", async () => {
    const { admin } = await setup();
    await makeMember({ email: "cpp1@example.test" });
    await post({ ...SAVE, audience: "nobody" });
    expect(await audits()).toEqual([]);
    await post(SAVE);
    const [c] = await campaigns();
    await post({ ...SAVE, id: c.id, subject: "Edited" });
    await post({ action: "test", id: c.id, to: "x@example.test" });
    await post({ action: "duplicate", id: c.id });
    const copy = (await campaigns()).find((r) => r.id !== c.id)!;
    await post({ action: "delete", id: copy.id });
    await post({ action: "send", id: c.id, confirm: "on", count: "1" });
    const a = await audits();
    expect(a.every((r) => r.channel === "web" && r.actor_id === admin.id && r.entity === "campaign")).toBe(true);
    expect(a.map((r) => [r.entity_id, r.action, r.detail])).toEqual([
      [c.id, "created", "Spring update"],
      [c.id, "saved", "Edited"],
      [c.id, "test_failed", "x@example.test"],
      [copy.id, "duplicated", `From ${c.id}`],
      [copy.id, "deleted", "Edited"],
      [c.id, "sent", "1 recipients: 0 sent, 1 failed"],
    ]);
  });
});
