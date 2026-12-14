import { beforeEach, describe, expect, it, vi } from "vitest";

// Characterization tests for POST /api/admin/members and POST /api/admin/members/cpp: pin today's web
// behavior (flash text, link and kind, redirects, member_events rows) so the move to
// lib/admin/members.ts can't change it.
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
import { POST } from "@/app/api/admin/members/route";
import { POST as CPP } from "@/app/api/admin/members/cpp/route";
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

async function send(handler: (r: Request) => Promise<Response>, path: string, body: Record<string, string> | FormData) {
  const isForm = body instanceof FormData;
  const res = await handler(
    new Request(`${SITE}${path}`, {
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
const post = (fields: Record<string, string>) => send(POST, "/api/admin/members", fields);
const cpp = (fields: Record<string, string> | FormData) => send(CPP, "/api/admin/members/cpp", fields);

const flash = () => {
  const raw = scope.cookies.get("labb_flash");
  return raw ? (JSON.parse(raw) as { msg: string; link?: string; kind: string }) : null;
};

const events = (memberId: string) =>
  sql()<{ event: string; detail: string | null; actor_id: string | null; ip: string | null }[]>`
    select event, detail, actor_id, ip from member_events where member_id = ${memberId} order by id`;
const memberRow = async (id: string) =>
  (await sql()<Record<string, unknown>[]>`select * from members where id = ${id}`)[0] as Record<string, unknown> & {
    status: string; role: string; session_version: number; cpp_status: string; cpp_start_date: Date | null; username: string;
  };
const byEmail = async (email: string) => (await sql()<{ id: string }[]>`select id from members where lower(email) = ${email}`)[0];
const audits = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events order by id`;

async function setup() {
  const admin = await makeAdmin({ name: "Ann Admin" });
  await sql()`update members set username = 'annadmin' where id = ${admin.id}`;
  admin.username = "annadmin";
  await signIn(admin);
  return { admin };
}

describe("POST /api/admin/members: create", () => {
  it("creates a member with no mail: setup link flash (ok), created + invite_sent 'link only' events", async () => {
    const { admin } = await setup();
    // Main relinks the CPP fee list after a create (Task 8C): a matching row gets the new member.
    await sql()`insert into cpp_fee_sheet (emails, partner, status, note) values ('jane.doe@example.test', 'Jane Clinic', 'past_due', 'made up')`;
    expect(await post({ action: "create", name: "Jane Doe", email: "Jane.Doe@Example.test", clinic: "Clinic X", cpp_start: "2026-01-15" })).toBe("/admin/members");
    const f = flash()!;
    expect(f.msg).toBe("Account created for Jane Doe. Email isn't set up, so send them this setup link (expires in 7 days):");
    expect(f.kind).toBe("ok");
    expect(f.link).toMatch(/^https:\/\/labb\.test\/account\/setup\?token=[\w-]{20,}$/);
    const m = await byEmail("jane.doe@example.test");
    const row = await memberRow(m.id);
    expect(row).toMatchObject({ username: "jane.doe", name: "Jane Doe", clinic: "Clinic X", role: "member", status: "invited", created_by: admin.id });
    const [{ d }] = await sql()<{ d: string }[]>`select to_char(cpp_start_date, 'YYYY-MM-DD') as d from members where id = ${m.id}`;
    expect(d).toBe("2026-01-15");
    expect(await events(m.id)).toEqual([
      { event: "created", detail: "role member", actor_id: admin.id, ip: IP },
      { event: "invite_sent", detail: "link only", actor_id: admin.id, ip: IP },
    ]);
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from member_tokens where member_id = ${m.id} and purpose = 'invite'`;
    expect(n).toBe(1);
    const [fee] = await sql()<{ member_id: string }[]>`select member_id from cpp_fee_sheet where partner = 'Jane Clinic'`;
    expect(fee.member_id).toBe(m.id);
    const [{ cpp_fee_status }] = await sql()<{ cpp_fee_status: string }[]>`select cpp_fee_status from members where id = ${m.id}`;
    // Same as main: the status copy only touches 'not_billed' members, and a new member's status is null.
    expect(cpp_fee_status).toBeNull();
  });

  // Main changed: create always makes a CPP member (admins are added in Settings -> Admin users).
  it("role=admin is ignored: the account is a member (main); an invalid cpp_start is ignored", async () => {
    await setup();
    await post({ action: "create", name: "Bo Boss", email: "bo@example.test", role: "admin", cpp_start: "2026-1-5" });
    const m = await byEmail("bo@example.test");
    const row = await memberRow(m.id);
    expect(row.role).toBe("member");
    expect(row.cpp_start_date).toBeNull();
    expect((await events(m.id))[0].detail).toBe("role member");
  });

  it("a duplicate email includes alternate sign-in emails (member_emails), as main checks", async () => {
    await setup();
    const owner = await makeMember({ name: "Alt Owner" });
    await sql()`insert into member_emails (member_id, email) values (${owner.id}, 'alt@example.test')`;
    await post({ action: "create", name: "New Person", email: "ALT@example.test" });
    expect(flash()).toMatchObject({ msg: "Alt Owner already has an account with alt@example.test. Open them in the list below instead of adding them again.", kind: "error" });
    expect(await byEmail("alt@example.test")).toBeUndefined();
  });

  it("a missing name or bad email flashes the error with what was received", async () => {
    await setup();
    await post({ action: "create", name: "", email: "x@example.test" });
    expect(flash()).toMatchObject({ msg: 'Enter a name and a valid email address (received "x@example.test").', kind: "error" });
    await post({ action: "create", name: "Jane", email: "" });
    expect(flash()).toMatchObject({ msg: 'Enter a name and a valid email address (received "blank").', kind: "error" });
    await post({ action: "create", name: "Jane", email: "NOPE" });
    expect(flash()!.msg).toBe('Enter a name and a valid email address (received "nope").');
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from members`;
    expect(n).toBe(1);
  });

  it("a duplicate email names the existing member", async () => {
    await setup();
    await makeMember({ name: "Old Timer", email: "taken@example.test" });
    expect(await post({ action: "create", name: "New", email: "TAKEN@example.test" })).toBe("/admin/members");
    expect(flash()).toMatchObject({
      msg: "Old Timer already has an account with taken@example.test. Open them in the list below instead of adding them again.",
      kind: "error",
    });
  });

  it("usernames: typed invalid, typed taken, admin's own ignored, auto with numeric suffix", async () => {
    await setup();
    const other = await makeMember({ name: "Uma User" });
    await sql()`update members set username = 'uma' where id = ${other.id}`;
    await post({ action: "create", name: "A", email: "a1@example.test", new_member_username: "Bad Name!" });
    expect(flash()).toMatchObject({
      msg: 'The username "bad name!" isn\'t valid. Use 3 to 40 lowercase letters, numbers, dots, dashes or underscores, or leave it blank.',
      kind: "error",
    });
    await post({ action: "create", name: "A", email: "a2@example.test", new_member_username: "UMA" });
    expect(flash()).toMatchObject({ msg: 'The username "uma" is taken by Uma User. Enter a different username, or leave it blank.', kind: "error" });
    // The admin's own username (browser autofill) is ignored: built from the email instead.
    await post({ action: "create", name: "Zed", email: "zed@example.test", new_member_username: "annadmin" });
    expect((await memberRow((await byEmail("zed@example.test")).id)).username).toBe("zed");
    // Typed and valid.
    await post({ action: "create", name: "Kay", email: "kay@example.test", new_member_username: "kay.k" });
    expect((await memberRow((await byEmail("kay@example.test")).id)).username).toBe("kay.k");
    // Auto: taken base gets 2, then 3; a short base is padded with "member".
    await post({ action: "create", name: "Zed Two", email: "zed@other.test" });
    expect((await memberRow((await byEmail("zed@other.test")).id)).username).toBe("zed2");
    await post({ action: "create", name: "Zed Three", email: "zed@third.test" });
    expect((await memberRow((await byEmail("zed@third.test")).id)).username).toBe("zed3");
    await post({ action: "create", name: "Al", email: "a@example.test" });
    expect((await memberRow((await byEmail("a@example.test")).id)).username).toBe("amember");
  });
});

describe("POST /api/admin/members: row actions", () => {
  it("resend: an active member gets the reset hint (error); an invited one gets a link and an event", async () => {
    const { admin } = await setup();
    const active = await makeMember({ name: "Act Ive" });
    await post({ id: active.id, action: "resend" });
    expect(flash()).toMatchObject({ msg: 'Act Ive has already set up their account. Use "Reset link" if they forgot their password.', kind: "error" });
    expect(await events(active.id)).toEqual([]);
    const inv = await makeMember({ name: "In Vited", status: "invited" });
    expect(await post({ id: inv.id, action: "resend" })).toBe("/admin/members");
    const f = flash()!;
    expect(f).toMatchObject({ msg: "Send In Vited this setup link (expires in 7 days):", kind: "ok" });
    expect(f.link).toMatch(/^https:\/\/labb\.test\/account\/setup\?token=/);
    expect(await events(inv.id)).toEqual([{ event: "invite_sent", detail: "link only", actor_id: admin.id, ip: IP }]);
  });

  it("resend: a disabled member still gets a link (as today)", async () => {
    await setup();
    const d = await makeMember({ name: "Dis Abled", status: "disabled" });
    await post({ id: d.id, action: "resend" });
    expect(flash()!.msg).toBe("Send Dis Abled this setup link (expires in 7 days):");
  });

  it("reset: invited member refused; active member gets a reset link and an event", async () => {
    const { admin } = await setup();
    const inv = await makeMember({ name: "In Vited", status: "invited" });
    await post({ id: inv.id, action: "reset" });
    expect(flash()).toMatchObject({ msg: "In Vited hasn't set up their account yet. Re-send the invite instead.", kind: "error" });
    const act = await makeMember({ name: "Act Ive" });
    await post({ id: act.id, action: "reset" });
    const f = flash()!;
    expect(f).toMatchObject({ msg: "Send Act Ive this password reset link (expires in 1 hour):", kind: "ok" });
    expect(f.link).toMatch(/^https:\/\/labb\.test\/reset-password\?token=[\w-]{20,}$/);
    expect(await events(act.id)).toEqual([{ event: "reset_link_created", detail: null, actor_id: admin.id, ip: IP }]);
  });

  // Main changed: admin accounts (the signed-in admin included) aren't found here, so self goes back to the list.
  it("disable: self (an admin) goes back to the list unchanged; another member disabled, session_version bumped, event logged", async () => {
    const { admin } = await setup();
    expect(await post({ id: admin.id, action: "disable" })).toBe("/admin/members");
    expect(flash()).toBeNull();
    expect((await memberRow(admin.id)).status).toBe("active");
    const m = await makeMember({ name: "Mo Member" });
    await post({ id: m.id, action: "disable" });
    expect(flash()).toMatchObject({ msg: "Mo Member is disabled and signed out everywhere.", kind: "ok" });
    const row = await memberRow(m.id);
    expect(row.status).toBe("disabled");
    expect(row.session_version).toBe(m.session_version + 1);
    expect(await events(m.id)).toEqual([{ event: "disabled", detail: null, actor_id: admin.id, ip: IP }]);
  });

  // Main changed: admin access moved to Settings -> Admin users (superadmin); promote/demote only flash that.
  it("promote / demote: refused with main's Settings message; nothing changes; self (an admin) goes back to the list", async () => {
    const { admin } = await setup();
    expect(await post({ id: admin.id, action: "demote" })).toBe("/admin/members");
    expect(flash()).toBeNull();
    expect((await memberRow(admin.id)).role).toBe("admin");
    const m = await makeMember({ name: "Mo Member" });
    for (const action of ["promote", "demote"]) {
      scope.cookies.delete("labb_flash");
      expect(await post({ id: m.id, action })).toBe("/admin/members");
      expect(flash()).toMatchObject({ msg: "Admin access is managed in Settings, Admin users.", kind: "error" });
    }
    const row = await memberRow(m.id);
    expect(row.role).toBe("member");
    expect(row.session_version).toBe(m.session_version);
    expect(await events(m.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("admin and reader accounts: resend, reset, disable and enable go back to the list and change nothing (main)", async () => {
    const { admin } = await setup();
    const other = await makeAdmin({ name: "Otto Admin" });
    const reader = await makeMember({ name: "Rita Reader", role: "reader" });
    for (const t of [other, reader, admin]) {
      for (const action of ["resend", "reset", "disable", "enable"]) {
        expect(await post({ id: t.id, action })).toBe("/admin/members");
      }
      const row = await memberRow(t.id);
      expect([row.status, row.session_version]).toEqual(["active", t.session_version]);
      expect(await events(t.id)).toEqual([]);
    }
    expect(flash()).toBeNull();
    expect(await audits()).toEqual([]);
  });

  it("enable: with a password becomes active; without one becomes invited with the hint", async () => {
    const { admin } = await setup();
    const withPw = await makeMember({ name: "Has Pw", status: "disabled" });
    await sql()`update members set password_hash = 'scrypt$x' where id = ${withPw.id}`;
    await post({ id: withPw.id, action: "enable" });
    expect(flash()).toMatchObject({ msg: "Has Pw is re-enabled.", kind: "ok" });
    expect((await memberRow(withPw.id)).status).toBe("active");
    const noPw = await makeMember({ name: "No Pw", status: "disabled" });
    await post({ id: noPw.id, action: "enable" });
    expect(flash()).toMatchObject({ msg: "No Pw is re-enabled. They still need to finish setup; re-send the invite.", kind: "ok" });
    expect((await memberRow(noPw.id)).status).toBe("invited");
    expect(await events(noPw.id)).toEqual([{ event: "enabled", detail: null, actor_id: admin.id, ip: IP }]);
  });

  it("a missing member or unknown action redirects to the list with no flash", async () => {
    await setup();
    expect(await post({ id: "00000000-0000-4000-8000-000000000000", action: "disable" })).toBe("/admin/members");
    const m = await makeMember();
    expect(await post({ id: m.id, action: "bogus" })).toBe("/admin/members");
    expect(flash()).toBeNull();
    expect(await events(m.id)).toEqual([]);
  });

  it("signed-out and non-admins go to login; cross-site goes to the list; nothing changes", async () => {
    const m = await makeMember({ name: "Mo Member" });
    expect(await post({ id: m.id, action: "disable" })).toBe("/login?next=/admin/members");
    await signIn(m);
    expect(await post({ id: m.id, action: "disable" })).toBe("/login?next=/admin/members");
    await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test", "cf-connecting-ip": IP });
    expect(await post({ id: m.id, action: "disable" })).toBe("/admin/members");
    expect((await memberRow(m.id)).status).toBe("active");
    expect(flash()).toBeNull();
  });
});

describe("POST /api/admin/members/cpp", () => {
  async function cppSetup() {
    const { admin } = await setup();
    const m = await makeMember({ name: "Cee Pee" });
    return { admin, m, back: `/admin/members/${m.id}` };
  }

  it("program: a bad date is refused; start date and status changes log events; unchanged logs none", async () => {
    const { admin, m, back } = await cppSetup();
    expect(await cpp({ id: m.id, action: "program", start: "2026-1-5", cpp_status: "active" })).toBe(back);
    expect(flash()).toMatchObject({ msg: "Enter the start date as a full date.", kind: "error" });
    expect(await cpp({ id: m.id, action: "program", start: "2026-02-01", cpp_status: "inactive" })).toBe(back);
    expect(flash()).toMatchObject({ msg: "Saved the CPP record for Cee Pee.", kind: "ok" });
    const row = await memberRow(m.id);
    expect(row.cpp_status).toBe("inactive");
    expect(row.cpp_status_changed_at).not.toBeNull();
    await cpp({ id: m.id, action: "program", start: "2026-02-01", cpp_status: "inactive" });
    await cpp({ id: m.id, action: "program", start: "", cpp_status: "active" });
    expect(await events(m.id)).toEqual([
      { event: "cpp_start_date", detail: "2026-02-01", actor_id: admin.id, ip: IP },
      { event: "cpp_inactive", detail: null, actor_id: admin.id, ip: IP },
      { event: "cpp_start_date", detail: "cleared", actor_id: admin.id, ip: IP },
      { event: "cpp_active", detail: null, actor_id: admin.id, ip: IP },
    ]);
  });

  it("program (main): prospect and terminated statuses log cpp_<status>; the fee status is saved and logged first", async () => {
    const { admin, m, back } = await cppSetup();
    expect(await cpp({ id: m.id, action: "program", start: "", cpp_status: "prospect", cpp_fee_status: "past_due" })).toBe(back);
    expect(flash()).toMatchObject({ msg: "Saved the CPP record for Cee Pee.", kind: "ok" });
    let row = await memberRow(m.id);
    expect([row.cpp_status, row.cpp_fee_status]).toEqual(["prospect", "past_due"]);
    // A blank fee select is "unknown" (null), as main's form sends it.
    await cpp({ id: m.id, action: "program", start: "", cpp_status: "terminated", cpp_fee_status: "" });
    row = await memberRow(m.id);
    expect([row.cpp_status, row.cpp_fee_status, row.status]).toEqual(["terminated", null, "active"]);
    // An unrecognised status is "active", as main parses it.
    await cpp({ id: m.id, action: "program", start: "", cpp_status: "bogus", cpp_fee_status: "" });
    expect((await memberRow(m.id)).cpp_status).toBe("active");
    expect(await events(m.id)).toEqual([
      { event: "cpp_fee_status", detail: "past_due", actor_id: admin.id, ip: IP },
      { event: "cpp_prospect", detail: null, actor_id: admin.id, ip: IP },
      { event: "cpp_fee_status", detail: "unknown", actor_id: admin.id, ip: IP },
      { event: "cpp_terminated", detail: null, actor_id: admin.id, ip: IP },
      { event: "cpp_active", detail: null, actor_id: admin.id, ip: IP },
    ]);
  });

  it("program on an admin or reader account goes back to the list and changes nothing", async () => {
    const { admin } = await cppSetup();
    const reader = await makeMember({ name: "Rita Reader", role: "reader" });
    for (const t of [admin, reader]) {
      expect(await cpp({ id: t.id, action: "program", start: "2026-02-01", cpp_status: "inactive" })).toBe("/admin/members");
      expect((await memberRow(t.id)).cpp_status).toBe("active");
      expect(await events(t.id)).toEqual([]);
    }
    expect(flash()).toBeNull();
  });

  it("upload: refuses no file, bad type, and wrong magic bytes; stores a real PDF and logs it", async () => {
    const { admin, m, back } = await cppSetup();
    const form = (file?: File, note?: string) => {
      const fd = new FormData();
      fd.set("id", m.id);
      fd.set("action", "upload");
      if (file) fd.set("contract", file);
      if (note) fd.set("note", note);
      return fd;
    };
    expect(await cpp(form())).toBe(back);
    expect(flash()).toMatchObject({ msg: "Choose a contract file to upload.", kind: "error" });
    await cpp(form(new File(["hello"], "notes.txt")));
    expect(flash()).toMatchObject({ msg: "Contracts can be PDF, Word, PNG or JPG files.", kind: "error" });
    await cpp(form(new File(["not a pdf"], "fake.pdf")));
    expect(flash()).toMatchObject({ msg: "That file doesn't look like a real .pdf file.", kind: "error" });
    await cpp(form(new File(["%PDF-1.4 made up"], "Signed contract #1.pdf"), "countersigned"));
    expect(flash()).toMatchObject({ msg: "Contract uploaded for Cee Pee.", kind: "ok" });
    const rows = await sql()<{ filename: string; content_type: string; note: string | null; uploaded_by: string }[]>`
      select filename, content_type, note, uploaded_by from member_contracts where member_id = ${m.id}`;
    expect(rows).toEqual([{ filename: "Signed contract _1.pdf", content_type: "application/pdf", note: "countersigned", uploaded_by: admin.id }]);
    expect(await events(m.id)).toEqual([{ event: "contract_uploaded", detail: "Signed contract _1.pdf", actor_id: admin.id, ip: IP }]);
    // Added with the refactor: one web audit row for the upload, none for the refusals.
    const [{ id: cid }] = await sql()<{ id: string }[]>`select id from member_contracts where member_id = ${m.id}`;
    expect(await audits()).toEqual([
      { actor_id: admin.id, channel: "web", entity: "member", entity_id: m.id, action: "contract_uploaded", detail: `Signed contract _1.pdf (#${cid})` },
    ]);
  });

  it("delete-contract: deletes and logs; a bad or other member's contract id does nothing", async () => {
    const { admin, m, back } = await cppSetup();
    const other = await makeMember();
    const [c] = await sql()<{ id: string }[]>`
      insert into member_contracts (member_id, filename, content_type, size_bytes, data) values (${m.id}, 'a.pdf', 'application/pdf', 4, ${Buffer.from("%PDF")}) returning id`;
    const [o] = await sql()<{ id: string }[]>`
      insert into member_contracts (member_id, filename, content_type, size_bytes, data) values (${other.id}, 'b.pdf', 'application/pdf', 4, ${Buffer.from("%PDF")}) returning id`;
    expect(await cpp({ id: m.id, action: "delete-contract", cid: "abc" })).toBe(back);
    expect(await cpp({ id: m.id, action: "delete-contract", cid: o.id })).toBe(back);
    expect(flash()).toBeNull();
    expect(await cpp({ id: m.id, action: "delete-contract", cid: c.id })).toBe(back);
    expect(flash()).toMatchObject({ msg: "Deleted a.pdf.", kind: "ok" });
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from member_contracts`;
    expect(n).toBe(1);
    expect(await events(m.id)).toEqual([{ event: "contract_deleted", detail: "a.pdf", actor_id: admin.id, ip: IP }]);
    // Added with the refactor: one web audit row for the delete, none for the no-ops.
    expect(await audits()).toEqual([
      { actor_id: admin.id, channel: "web", entity: "member", entity_id: m.id, action: "contract_deleted", detail: `a.pdf (#${c.id})` },
    ]);
  });

  it("a missing member goes to the list; an unknown action goes back; auth and origin as the members route", async () => {
    const { m, back } = await cppSetup();
    expect(await cpp({ id: "00000000-0000-4000-8000-000000000000", action: "program" })).toBe("/admin/members");
    expect(await cpp({ id: m.id, action: "bogus" })).toBe(back);
    expect(flash()).toBeNull();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.test", "cf-connecting-ip": IP });
    expect(await cpp({ id: m.id, action: "program", start: "", cpp_status: "inactive" })).toBe("/admin/members");
    scope.cookies = new Map();
    expect(await cpp({ id: m.id, action: "program", start: "", cpp_status: "inactive" })).toBe("/login?next=/admin/members");
    expect((await memberRow(m.id)).cpp_status).toBe("active");
  });
});

// Added with the refactor (not characterization): every web write adds one admin_events row.
describe("audit rows from the web", () => {
  it("each members/cpp write adds one channel 'web' admin_events row; refusals add none", async () => {
    const { admin } = await setup();
    const m = await makeMember({ name: "Mo Member" });
    await sql()`update members set password_hash = 'scrypt$x' where id = ${m.id}`;
    await post({ id: admin.id, action: "disable" });
    await post({ id: m.id, action: "resend" });
    expect(await audits()).toEqual([]);
    await post({ id: m.id, action: "disable" });
    await post({ id: m.id, action: "enable" });
    // Refused on main (Settings, Admin users): no audit row.
    await post({ id: m.id, action: "promote" });
    await post({ id: m.id, action: "demote" });
    await post({ id: m.id, action: "reset" });
    await cpp({ id: m.id, action: "program", start: "2026-02-01", cpp_status: "inactive" });
    await post({ action: "create", name: "Jane Doe", email: "jane@example.test" });
    const jane = await byEmail("jane@example.test");
    const a = await audits();
    expect(a.every((r) => r.channel === "web" && r.actor_id === admin.id && r.entity === "member")).toBe(true);
    expect(a.map((r) => [r.entity_id, r.action, r.detail])).toEqual([
      [m.id, "disabled", null],
      [m.id, "enabled", "active"],
      [m.id, "reset_link_created", null],
      [m.id, "cpp_program", "start 2026-02-01, inactive"],
      [jane.id, "created", "role member"],
    ]);
    expect(JSON.stringify(a)).not.toMatch(/token=/);
  });
});
