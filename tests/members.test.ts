import { beforeEach, describe, expect, it, vi } from "vitest";

// lib/mail is replaced with an in-memory fake: nothing can reach a mail provider, and a test can
// pretend mail is set up (providers non-empty) to exercise the invite executors.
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
    sendMail: async (to: string, subject: string, _html: string, text: string) => {
      mail.sent.push({ to, subject, text });
      return mail.sendOk;
    },
  };
});

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import type { AdminCtx } from "@/lib/admin/context";
import {
  createMember,
  createResetLink,
  getMemberDetail,
  memberExecutors,
  NO_MAIL,
  resendInvite,
  searchMembers,
  setCppProgram,
  setMemberDisabled,
} from "@/lib/admin/members";
import { decidePending, proposeAction, registerExecutor, type Executor } from "@/lib/pending";
import { makeAdmin, makeLead, makeMember, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  mail.providers = [];
  mail.sendOk = false;
  mail.sent = [];
});

const claude = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });
const web = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "web", ip: "10.0.0.1" });

const events = (memberId: string) =>
  sql()<{ event: string; detail: string | null; actor_id: string | null; ip: string | null }[]>`
    select event, detail, actor_id, ip from member_events where member_id = ${memberId} order by id`;
const audits = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events where entity = 'member' order by id`;
const row = async (id: string) =>
  (await sql()<{ status: string; role: string; session_version: number; cpp_status: string; cpp_start: string | null }[]>`
    select status, role, session_version, cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start from members where id = ${id}`)[0];
const memberCount = async () => (await sql()<{ n: number }[]>`select count(*)::int as n from members`)[0].n;
const tokenCount = async (id: string) => (await sql()<{ n: number }[]>`select count(*)::int as n from member_tokens where member_id = ${id}`)[0].n;
const noLink = (v: unknown) => {
  const s = JSON.stringify(v);
  expect(s).not.toMatch(/token=/);
  expect(s).not.toMatch(/setupLink/);
};

describe("createMember", () => {
  it("a duplicate email fails naming the existing member and writes nothing", async () => {
    const admin = await makeAdmin();
    await makeMember({ name: "Old Timer", email: "taken@example.test" });
    const r = await createMember(claude(admin), { name: "New", email: "Taken@Example.test" });
    expect(r).toEqual({ ok: false, error: "Old Timer already has an account with taken@example.test. Open them in the list below instead of adding them again." });
    expect(await memberCount()).toBe(2);
    expect(await audits()).toEqual([]);
  });

  it("with no mail set up: emailed false and a setupLink (for the web to show once)", async () => {
    const admin = await makeAdmin();
    const r = await createMember(web(admin), { name: "Jane Doe", email: "jane@example.test" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data!.emailed).toBe(false);
    expect(r.data!.setupLink).toMatch(/^https:\/\/labb\.test\/account\/setup\?token=/);
    expect(await events(r.data!.id)).toEqual([
      { event: "created", detail: "role member", actor_id: admin.id, ip: "10.0.0.1" },
      { event: "invite_sent", detail: "link only", actor_id: admin.id, ip: "10.0.0.1" },
    ]);
    expect(await audits()).toEqual([{ actor_id: admin.id, channel: "web", entity: "member", entity_id: r.data!.id, action: "created", detail: "role member" }]);
  });

  it("with mail working: emailed true, no setupLink, the invite went to the member", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const r = await createMember(claude(admin), { name: "Jane Doe", email: "jane@example.test" });
    expect(r).toEqual({ ok: true, message: "Account created for Jane Doe. Setup email sent to jane@example.test.", data: { id: expect.any(String), emailed: true } });
    expect(mail.sent.map((m) => m.to)).toEqual(["jane@example.test"]);
    const ev = await events((r as { data: { id: string } }).data.id);
    expect(ev.map((e) => [e.event, e.detail])).toEqual([["created", "role member (via Claude)"], ["invite_sent", "emailed (via Claude)"]]);
  });

  it("requireMail refuses before any write when no mail is set up", async () => {
    const admin = await makeAdmin();
    expect(await createMember(claude(admin), { name: "Jane", email: "j@example.test" }, { requireMail: true })).toEqual({ ok: false, error: NO_MAIL });
    expect(await memberCount()).toBe(1);
  });

  it("an impossible start date is refused (it used to fail in the database)", async () => {
    const admin = await makeAdmin();
    const r = await createMember(web(admin), { name: "Jane", email: "j@example.test", cppStart: "2026-02-30" });
    expect(r).toEqual({ ok: false, error: "Enter the start date as a full date." });
  });

  it("an email taken between the check and the insert gives the friendly message, not a throw", async () => {
    const admin = await makeAdmin();
    // Hold the other insert open so ours waits on the unique index, then commit it.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const other = sql().begin(async (tx) => {
      await tx`insert into members (username, email, name) values ('racer', 'race@example.test', 'Ray Racer')`;
      await gate;
    });
    await new Promise((r) => setTimeout(r, 50));
    const mine = createMember(web(admin), { name: "Jane", email: "race@example.test" });
    await new Promise((r) => setTimeout(r, 100));
    release();
    await other;
    expect(await mine).toEqual({ ok: false, error: "Ray Racer already has an account with race@example.test. Open them in the list below instead of adding them again." });
  });
});

describe("other member writes", () => {
  it("an admin can't disable themselves", async () => {
    const admin = await makeAdmin();
    expect(await setMemberDisabled(claude(admin), admin.id, true)).toEqual({ ok: false, error: "You can't disable your own account." });
    expect((await row(admin.id)).status).toBe("active");
    expect(await audits()).toEqual([]);
  });

  it("disable bumps session_version and logs (via Claude) with a claude audit row", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo" });
    expect(await setMemberDisabled(claude(admin), m.id, true)).toEqual({ ok: true, message: "Mo is disabled and signed out everywhere." });
    expect(await row(m.id)).toMatchObject({ status: "disabled", session_version: m.session_version + 1 });
    expect(await events(m.id)).toEqual([{ event: "disabled", detail: "(via Claude)", actor_id: admin.id, ip: null }]);
    expect(await audits()).toEqual([{ actor_id: admin.id, channel: "claude", entity: "member", entity_id: m.id, action: "disabled", detail: null }]);
  });

  it("enable without a password → invited; with one → active", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo", status: "disabled" });
    expect((await setMemberDisabled(claude(admin), m.id, false)).ok).toBe(true);
    expect((await row(m.id)).status).toBe("invited");
    await sql()`update members set status = 'disabled', password_hash = 'scrypt$x' where id = ${m.id}`;
    await setMemberDisabled(claude(admin), m.id, false);
    expect((await row(m.id)).status).toBe("active");
  });

  it("setCppProgram logs cpp_inactive and the start date; refuses a bad date or status", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Cee" });
    expect(await setCppProgram(claude(admin), m.id, { start: "2026-02-01", status: "inactive" })).toEqual({ ok: true, message: "Saved the CPP record for Cee." });
    expect(await row(m.id)).toMatchObject({ cpp_status: "inactive", cpp_start: "2026-02-01" });
    expect((await events(m.id)).map((e) => [e.event, e.detail])).toEqual([
      ["cpp_start_date", "2026-02-01 (via Claude)"],
      ["cpp_inactive", "(via Claude)"],
    ]);
    expect(await setCppProgram(claude(admin), m.id, { start: "2026-02-30", status: "active" })).toEqual({ ok: false, error: "Enter the start date as a full date." });
    expect(await setCppProgram(claude(admin), m.id, { start: null, status: "paused" as "active" })).toEqual({ ok: false, error: "Choose active, inactive, prospect, terminated." });
  });

  it("resendInvite refuses an active member; createResetLink refuses an invited one; there is no role change", async () => {
    const admin = await makeAdmin();
    const act = await makeMember({ name: "Act" });
    const inv = await makeMember({ name: "Inv", status: "invited" });
    expect(await resendInvite(web(admin), act.id)).toEqual({ ok: false, error: 'Act has already set up their account. Use "Reset link" if they forgot their password.' });
    expect(await createResetLink(web(admin), inv.id)).toEqual({ ok: false, error: "Inv hasn't set up their account yet. Re-send the invite instead." });
    // Main moved admin access to the superadmin's Settings -> Admin users page: the service no longer has a role change.
    expect(Object.keys(await import("@/lib/admin/members"))).not.toContain("setMemberRole");
    const link = await createResetLink(web(admin), act.id);
    expect(link.ok && link.data!.link).toMatch(/^https:\/\/labb\.test\/reset-password\?token=/);
  });

  it("bad and missing ids fail with 'Member not found.'", async () => {
    const admin = await makeAdmin();
    for (const id of ["nope", "00000000-0000-4000-8000-000000000000"]) {
      expect(await setMemberDisabled(claude(admin), id, true)).toEqual({ ok: false, error: "Member not found." });
      expect(await resendInvite(claude(admin), id)).toEqual({ ok: false, error: "Member not found." });
      expect(await setCppProgram(claude(admin), id, { start: null, status: "active" })).toEqual({ ok: false, error: "Member not found." });
    }
  });
});

describe("Task 7A fixes", () => {
  // Makes the COMMIT fail (a deferred constraint trigger) for this admin's admin_events rows, to prove
  // everything written in the same transaction rolls back with the audit row. Dropped right after.
  async function withAuditRefused<T>(actorId: string, fn: () => Promise<T>): Promise<T> {
    const name = `t7_refuse_audit_${actorId.replace(/-/g, "").slice(0, 12)}`;
    await sql().unsafe(`create function ${name}() returns trigger language plpgsql as $$
      begin
        if NEW.actor_id = '${actorId}' then raise exception 'audit refused at commit'; end if;
        return NEW;
      end $$`);
    await sql().unsafe(`create constraint trigger ${name} after insert on admin_events
      deferrable initially deferred for each row execute function ${name}()`);
    try {
      return await fn();
    } finally {
      await sql().unsafe(`drop trigger if exists ${name} on admin_events`);
      await sql().unsafe(`drop function if exists ${name}()`);
    }
  }

  it("setCppProgram: a failed audit rolls back the update and every member_events row (cpp_active/inactive too)", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Cee" });
    await expect(withAuditRefused(admin.id, () => setCppProgram(claude(admin), m.id, { start: "2026-02-01", status: "inactive" }))).rejects.toThrow(
      "audit refused at commit",
    );
    await expect(withAuditRefused(admin.id, () => setCppProgram(claude(admin), m.id, { start: null, status: "inactive" }))).rejects.toThrow(
      "audit refused at commit",
    );
    expect(await row(m.id)).toMatchObject({ cpp_status: "active", cpp_start: null });
    expect(await events(m.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("setCppProgram strict: a record that already matches fails and writes nothing; the web still saves it", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Cee" });
    await sql()`update members set cpp_start_date = '2026-02-01', cpp_status = 'inactive' where id = ${m.id}`;
    expect(await setCppProgram(claude(admin), m.id, { start: "2026-02-01", status: "inactive" }, { strict: true })).toEqual({
      ok: false,
      error: "Already set; nothing to change.",
    });
    expect(await events(m.id)).toEqual([]);
    expect(await audits()).toEqual([]);
    expect((await setCppProgram(web(admin), m.id, { start: "2026-02-01", status: "inactive" })).ok).toBe(true);
    expect(await events(m.id)).toEqual([]);
    expect((await audits()).map((a) => a.action)).toEqual(["cpp_program"]);
  });

  it("createMember: a whitespace-only cppStart is stored as no start date", async () => {
    const admin = await makeAdmin();
    const r = await createMember(web(admin), { name: "Jane", email: "j@example.test", cppStart: "   " });
    expect(r.ok).toBe(true);
    expect((await row((r as { data: { id: string } }).data.id)).cpp_start).toBeNull();
    const r2 = await createMember(web(admin), { name: "Jim", email: "jim@example.test", cppStart: " 2026-01-15 " });
    expect((await row((r2 as { data: { id: string } }).data.id)).cpp_start).toBe("2026-01-15");
  });

  it("member_create: a whitespace-only cppStart is left out of the summary and not stored", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const input = { name: "Jane Doe", email: "jane@example.test", cppStart: "  " };
    expect(await memberExecutors.member_create.validate(input, claude(admin))).toEqual({
      ok: true,
      summary: "Create a CPP member account for Jane Doe (jane@example.test), and email them a setup link.",
    });
    const r = await memberExecutors.member_create.run(input, claude(admin));
    expect(r.ok).toBe(true);
    expect((await row((r as { data: { id: string } }).data.id)).cpp_start).toBeNull();
  });

  it("member_set_cpp_program: a whitespace-only start means none, in validate and run", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo", email: "mo@example.test" });
    const from0 = { start: null, status: "active", fee: null };
    expect(await memberExecutors.member_set_cpp_program.validate({ memberId: m.id, start: "   ", status: "active", fee: null, from: from0 }, claude(admin))).toEqual({
      ok: false,
      error: "Nothing to change: Mo's CPP record already says that.",
    });
    await sql()`update members set cpp_start_date = '2026-02-01' where id = ${m.id}`;
    const from1 = { start: "2026-02-01", status: "active", fee: null };
    expect(await memberExecutors.member_set_cpp_program.validate({ memberId: m.id, start: " ", status: "active", fee: null, from: from1 }, claude(admin))).toEqual({
      ok: true,
      summary: "Set the CPP record for Mo (mo@example.test) to start none, program active, fee unknown (now start 2026-02-01, program active, fee unknown).",
    });
    expect((await memberExecutors.member_set_cpp_program.run({ memberId: m.id, start: " ", status: "active", fee: null, from: from1 }, claude(admin))).ok).toBe(true);
    expect((await row(m.id)).cpp_start).toBeNull();
  });
});

describe("reads", () => {
  it("searchMembers filters, caps at 200 and never returns password hashes", async () => {
    await makeAdmin({ name: "Ann Admin" });
    const m = await makeMember({ name: "Zoe Clinic" });
    await sql()`update members set password_hash = 'scrypt$secret', cpp_status = 'inactive' where id = ${m.id}`;
    await makeMember({ name: "Inv Ited", status: "invited" });
    const all = await searchMembers({ limit: 1000 });
    // Main's members list shows no admins (or readers): the admin is left out.
    expect(all).toHaveLength(2);
    expect(JSON.stringify(all)).not.toMatch(/scrypt|password/);
    expect((await searchMembers({ q: "zoe" })).map((r) => r.name)).toEqual(["Zoe Clinic"]);
    await expect(searchMembers({ role: "admin" })).rejects.toThrow("role must be member, learner or rep.");
    expect((await searchMembers({ status: "invited" })).map((r) => r.name)).toEqual(["Inv Ited"]);
    expect((await searchMembers({ cpp: "inactive" })).map((r) => r.name)).toEqual(["Zoe Clinic"]);
    expect(await searchMembers({ limit: 1 })).toHaveLength(1);
    await expect(searchMembers({ role: "root" })).rejects.toThrow("role must be");
  });

  it("getMemberDetail: profile, events, contracts without bytes, quotes, leads passed; no tokens", async () => {
    const admin = await makeAdmin();
    const r = await createMember(web(admin), { name: "Jane Doe", email: "jane@example.test" });
    const id = (r as { data: { id: string } }).data.id;
    await sql()`insert into member_contracts (member_id, filename, content_type, size_bytes, data) values (${id}, 'c.pdf', 'application/pdf', 4, ${Buffer.from("%PDF")})`;
    await makeLead({ owner: "partner", partner_id: id } as never);
    const d = (await getMemberDetail(id))!;
    expect(d.member).toMatchObject({ id, name: "Jane Doe", status: "invited", contracts: 1 });
    expect(d.events.map((e) => e.event)).toEqual(["invite_sent", "created"]);
    expect(d.contracts).toEqual([{ id: expect.any(String), filename: "c.pdf", size_bytes: 4, note: null, uploaded_at: expect.any(Date) }]);
    expect(d.quotes).toEqual([]);
    expect(d.leadsPassed).toBe(1);
    expect(JSON.stringify(d)).not.toMatch(/token|password|%PDF/);
    expect(await getMemberDetail("nope")).toBeNull();
    expect(await getMemberDetail("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("memberExecutors", () => {
  const E = memberExecutors;

  it("invite executors refuse when no mail is set up", async () => {
    const admin = await makeAdmin();
    const inv = await makeMember({ status: "invited" });
    expect(await E.member_create.validate({ name: "Jane", email: "j@example.test" }, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    expect(await E.member_resend_invite.validate({ memberId: inv.id }, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    // run re-checks before any write.
    expect(await E.member_create.run({ name: "Jane", email: "j@example.test" }, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    expect(await E.member_resend_invite.run({ memberId: inv.id }, claude(admin))).toEqual({ ok: false, error: NO_MAIL });
    expect(await memberCount()).toBe(2);
    expect(await tokenCount(inv.id)).toBe(0);
  });

  it("member_create: forces role member, deterministic summary, run result has no setupLink or token=", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const input = { name: "Jane Doe", email: "Jane@Example.test", clinic: "Clinic X", role: "admin", cppStart: "2026-01-15" };
    const v1 = await E.member_create.validate(input, claude(admin));
    const v2 = await E.member_create.validate(input, claude(admin));
    expect(v1).toEqual({ ok: true, summary: "Create a CPP member account for Jane Doe (jane@example.test), clinic Clinic X, CPP start 2026-01-15, and email them a setup link." });
    expect(v2).toEqual(v1);
    const r = await E.member_create.run(input, claude(admin));
    expect(r.ok).toBe(true);
    noLink(r);
    const id = (r as { data: { id: string } }).data.id;
    expect((await row(id)).role).toBe("member");
    // The link went by email only.
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].text).toMatch(/token=/);
  });

  it("member_create when the send fails: honest message, still no link", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = false;
    const admin = await makeAdmin();
    const r = await E.member_create.run({ name: "Jane", email: "j@example.test" }, claude(admin));
    expect(r).toEqual({
      ok: true,
      message: "Account created, but the setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.",
      data: { id: expect.any(String), emailed: false },
    });
    noLink(r);
  });

  it("member_create validate: duplicate email, bad input, over-long fields", async () => {
    mail.providers = ["Fake"];
    const admin = await makeAdmin();
    await makeMember({ name: "Old", email: "old@example.test" });
    expect((await E.member_create.validate({ name: "X", email: "OLD@example.test" }, claude(admin))).ok).toBe(false);
    expect(await E.member_create.validate({ name: "X" }, claude(admin))).toEqual({ ok: false, error: "name and email are required." });
    expect(await E.member_create.validate({ name: "x".repeat(121), email: "a@example.test" }, claude(admin))).toEqual({ ok: false, error: "name can be at most 120 characters." });
  });

  it("member_resend_invite: refuses active, disabled and admins; run strips the link", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const other = await makeAdmin({ name: "Other Admin", status: "invited" });
    const act = await makeMember({ name: "Act" });
    const dis = await makeMember({ name: "Dis", status: "disabled" });
    const inv = await makeMember({ name: "Inv", status: "invited", email: "inv@example.test" });
    expect(await E.member_resend_invite.validate({ memberId: act.id }, claude(admin))).toEqual({ ok: false, error: "Act has already set up their account." });
    expect(await E.member_resend_invite.validate({ memberId: dis.id }, claude(admin))).toEqual({ ok: false, error: "Dis is disabled. Enable them first." });
    expect((await E.member_resend_invite.validate({ memberId: other.id }, claude(admin))).ok).toBe(false);
    expect(await E.member_resend_invite.validate({ memberId: inv.id }, claude(admin))).toEqual({
      ok: true,
      summary: "Email a new setup link to Inv (inv@example.test). Their earlier setup link stops working.",
    });
    const r = await E.member_resend_invite.run({ memberId: inv.id }, claude(admin));
    expect(r).toEqual({ ok: true, message: "Setup email re-sent to inv@example.test.", data: { emailed: true } });
    noLink(r);
    expect(await audits()).toEqual([{ actor_id: admin.id, channel: "claude", entity: "member", entity_id: inv.id, action: "invite_sent", detail: "emailed" }]);
  });

  it("member_disable / member_enable / member_set_cpp_program validate and summaries", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo", email: "mo@example.test" });
    expect(await E.member_disable.validate({ memberId: admin.id }, claude(admin))).toEqual({ ok: false, error: "You can't disable your own account." });
    expect(await E.member_disable.validate({ memberId: "nope" }, claude(admin))).toEqual({ ok: false, error: "memberId must be a member id." });
    expect(await E.member_disable.validate({ memberId: m.id }, claude(admin))).toEqual({ ok: true, summary: "Disable Mo (mo@example.test) (now active). They will be signed out everywhere." });
    expect(await E.member_enable.validate({ memberId: m.id }, claude(admin))).toEqual({ ok: false, error: "Mo isn't disabled." });
    const from = { start: null, status: "active", fee: null };
    expect(await E.member_set_cpp_program.validate({ memberId: m.id, start: null, status: "active", fee: null, from }, claude(admin))).toEqual({
      ok: false,
      error: "Nothing to change: Mo's CPP record already says that.",
    });
    expect(await E.member_set_cpp_program.validate({ memberId: m.id, start: "2026-03-01", status: "inactive", fee: "past_due", from }, claude(admin))).toEqual({
      ok: true,
      summary: "Set the CPP record for Mo (mo@example.test) to start 2026-03-01, program inactive, fee past due (now start none, program active, fee unknown).",
    });
    // An admin is never found (main hides admins from member actions).
    expect(await E.member_set_cpp_program.validate({ memberId: admin.id, start: null, status: "inactive", fee: null, from }, claude(admin))).toEqual({
      ok: false,
      error: "Member not found.",
    });
  });
});

describe("member executors re-check inside the write", () => {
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
  for (const [k, e] of Object.entries(memberExecutors)) registerExecutor(`t7_${k}`, wrap(e));
  beforeEach(() => void (race.after = undefined));

  async function approve(tool: string, input: unknown, admin: Member, change: () => Promise<unknown>) {
    const p = await proposeAction(claude(admin), `t7_${tool}`, input);
    expect(p.ok).toBe(true);
    race.after = change;
    const r = await decidePending(p.ok ? p.data!.id : "", admin, "approve");
    race.after = undefined;
    return r;
  }
  const stored = async () => (await sql()<{ result: string | null }[]>`select result from admin_pending_actions order by created_at desc limit 1`)[0].result;

  it("create: the email is taken after validate → fails with the duplicate message, nothing created", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const r = await approve("member_create", { name: "Jane", email: "jane@example.test" }, admin, () =>
      sql()`insert into members (username, email, name) values ('sneak', 'jane@example.test', 'Sneaky Sam')`,
    );
    expect(r).toEqual({ ok: false, error: "Sneaky Sam already has an account with jane@example.test. Open them in the list below instead of adding them again." });
    expect(await memberCount()).toBe(2);
    expect(mail.sent).toEqual([]);
  });

  it("create: mail switched off after validate → refused before any write", async () => {
    mail.providers = ["Fake"];
    const admin = await makeAdmin();
    const r = await approve("member_create", { name: "Jane", email: "jane@example.test" }, admin, async () => void (mail.providers = []));
    expect(r).toEqual({ ok: false, error: NO_MAIL });
    expect(await memberCount()).toBe(1);
  });

  it("create approved end to end: the stored result has no link", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = false;
    const admin = await makeAdmin();
    const r = await approve("member_create", { name: "Jane", email: "jane@example.test" }, admin, async () => {});
    expect(r.ok).toBe(true);
    noLink(r);
    expect(await stored()).not.toMatch(/token=|https?:/);
  });

  it("resend: the member finished setup after validate → fails, no token created", async () => {
    mail.providers = ["Fake"];
    mail.sendOk = true;
    const admin = await makeAdmin();
    const inv = await makeMember({ name: "Inv", status: "invited" });
    const r = await approve("member_resend_invite", { memberId: inv.id }, admin, () => sql()`update members set status = 'disabled' where id = ${inv.id}`);
    expect(r).toEqual({ ok: false, error: "Inv is disabled. Enable them first." });
    expect(await tokenCount(inv.id)).toBe(0);
    expect(mail.sent).toEqual([]);
  });

  it("disable: already disabled or made admin after validate → fails, no event", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo" });
    expect(await approve("member_disable", { memberId: m.id }, admin, () => sql()`update members set status = 'disabled' where id = ${m.id}`)).toEqual({
      ok: false,
      error: "Mo is already disabled.",
    });
    await sql()`update members set status = 'active' where id = ${m.id}`;
    // Main hides admin accounts from member actions, so one made admin since is simply not found.
    expect(await approve("member_disable", { memberId: m.id }, admin, () => sql()`update members set role = 'admin' where id = ${m.id}`)).toEqual({
      ok: false,
      error: "Member not found.",
    });
    expect(await events(m.id)).toEqual([]);
  });

  it("enable: re-enabled by someone else after validate → fails", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo", status: "disabled" });
    expect(await approve("member_enable", { memberId: m.id }, admin, () => sql()`update members set status = 'active' where id = ${m.id}`)).toEqual({
      ok: false,
      error: "Mo isn't disabled.",
    });
    expect(await events(m.id)).toEqual([]);
  });

  it("cpp program: the record is set to the same values after validate → fails, nothing written", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo" });
    expect(
      await approve("member_set_cpp_program", { memberId: m.id, start: "2026-03-01", status: "inactive", fee: null, from: { start: null, status: "active", fee: null } }, admin, () =>
        sql()`update members set cpp_start_date = '2026-03-01', cpp_status = 'inactive' where id = ${m.id}`,
      ),
    ).toEqual({ ok: false, error: "Changed since this was requested. Ask Claude again." });
    expect(await events(m.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("cpp program: made an admin or a learner after validate → fails; otherwise applies", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo" });
    const prog = { start: null, status: "inactive", fee: null, from: { start: null, status: "active", fee: null } };
    expect(
      await approve("member_set_cpp_program", { memberId: m.id, ...prog }, admin, () => sql()`update members set role = 'admin' where id = ${m.id}`),
    ).toEqual({ ok: false, error: "Member not found." });
    // A learner (not a CPP member account) is refused inside the write too.
    await sql()`update members set role = 'member' where id = ${m.id}`;
    expect(
      await approve("member_set_cpp_program", { memberId: m.id, ...prog }, admin, () => sql()`update members set role = 'learner' where id = ${m.id}`),
    ).toEqual({ ok: false, error: "Mo isn't a CPP member account." });
    await sql()`update members set role = 'member' where id = ${m.id}`;
    expect(await approve("member_set_cpp_program", { memberId: m.id, ...prog }, admin, async () => {})).toEqual({
      ok: true,
      message: "Saved the CPP record for Mo.",
      data: { status: "approved", result: "Saved the CPP record for Mo." },
    });
    expect((await row(m.id)).cpp_status).toBe("inactive");
  });
});

// Task 8C: behavior ported from main's members routes.
describe("main's member rules (Task 8C)", () => {
  it("admin and reader accounts are never found: no search, detail, disable, enable, resend, reset or CPP change", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    const other = await makeAdmin({ name: "Otto Admin" });
    const reader = await makeMember({ name: "Rita Reader", role: "reader" });
    await makeMember({ name: "Mo Member" });
    expect((await searchMembers({ limit: 200 })).map((r) => r.name)).toEqual(["Mo Member"]);
    expect(await searchMembers({ q: "rita" })).toEqual([]);
    for (const t of [other, reader]) {
      const nf = { ok: false, error: "Member not found." };
      expect(await getMemberDetail(t.id)).toBeNull();
      expect(await setMemberDisabled(web(admin), t.id, true)).toEqual(nf);
      expect(await setMemberDisabled(claude(admin), t.id, false)).toEqual(nf);
      expect(await resendInvite(web(admin), t.id)).toEqual(nf);
      expect(await createResetLink(web(admin), t.id)).toEqual(nf);
      expect(await setCppProgram(web(admin), t.id, { start: null, status: "inactive" })).toEqual(nf);
      for (const tool of ["member_disable", "member_enable", "member_resend_invite"] as const) {
        mail.providers = ["Fake"];
        expect(await memberExecutors[tool].validate({ memberId: t.id }, claude(admin))).toEqual(nf);
        mail.providers = [];
      }
      expect((await row(t.id)).status).toBe("active");
    }
    expect(await events(other.id)).toEqual([]);
    expect(await events(reader.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("a duplicate-email check includes a member's alternate sign-in emails (member_emails)", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Alt Owner" });
    await sql()`insert into member_emails (member_id, email) values (${m.id}, 'second@example.test')`;
    expect(await createMember(web(admin), { name: "New", email: "Second@Example.test" })).toEqual({
      ok: false,
      error: "Alt Owner already has an account with second@example.test. Open them in the list below instead of adding them again.",
    });
    mail.providers = ["Fake"];
    expect(await memberExecutors.member_create.validate({ name: "New", email: "second@example.test" }, claude(admin))).toEqual({
      ok: false,
      error: "Alt Owner already has an account with second@example.test. Open them in the list below instead of adding them again.",
    });
  });

  it("create is always role member and relinks the CPP fee list and signed agreements (best effort)", async () => {
    const admin = await makeAdmin();
    await sql()`insert into cpp_fee_sheet (emails, partner, status, note) values ('x@other.example.test; fee@clinic.example.test', 'Fee Clinic', 'past_due', 'made up')`;
    await sql()`insert into cpp_pandadoc_contracts (pandadoc_id, partner_company, partner_email, signed_on, drive_url, title, size_bytes)
      values ('pd-test-1', 'Fee Clinic', 'fee@clinic.example.test', '2025-06-01', 'https://drive.example.test/pd-test-1', 'Signed CPP agreement', 1234)`;
    const r = await createMember(web(admin), { name: "Fee Clinic", email: "fee@clinic.example.test", role: "admin" } as never);
    expect(r.ok).toBe(true);
    const id = (r as { data: { id: string } }).data.id;
    expect((await row(id)).role).toBe("member");
    const [f] = await sql()<{ member_id: string }[]>`select member_id from cpp_fee_sheet where partner = 'Fee Clinic'`;
    expect(f.member_id).toBe(id);
    const [c] = await sql()<{ filename: string; external_url: string }[]>`select filename, external_url from member_contracts where member_id = ${id}`;
    expect(c).toEqual({ filename: "Signed CPP agreement", external_url: "https://drive.example.test/pd-test-1" });
  });

  it("setCppProgram: prospect and terminated statuses log cpp_<status>; the fee status logs first; fee undefined keeps it", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Cee" });
    expect(await setCppProgram(web(admin), m.id, { start: "2026-02-01", status: "prospect", fee: "current" })).toEqual({ ok: true, message: "Saved the CPP record for Cee." });
    expect((await events(m.id)).map((e) => [e.event, e.detail])).toEqual([
      ["cpp_fee_status", "current"],
      ["cpp_start_date", "2026-02-01"],
      ["cpp_prospect", null],
    ]);
    const [f] = await sql()<{ cpp_fee_status: string; cpp_fee_note: string | null; as_of: boolean }[]>`
      select cpp_fee_status, cpp_fee_note, cpp_fee_as_of = current_date as as_of from members where id = ${m.id}`;
    expect(f).toEqual({ cpp_fee_status: "current", cpp_fee_note: null, as_of: true });
    // fee left out: kept. The web's "terminated" here only changes the record (main's program form).
    await setCppProgram(web(admin), m.id, { start: "2026-02-01", status: "terminated" });
    expect((await row(m.id)).cpp_status).toBe("terminated");
    expect((await row(m.id)).status).toBe("active");
    // null: unknown.
    await setCppProgram(claude(admin), m.id, { start: "2026-02-01", status: "terminated", fee: null });
    expect((await events(m.id)).slice(3).map((e) => [e.event, e.detail])).toEqual([
      ["cpp_terminated", null],
      ["cpp_fee_status", "unknown (via Claude)"],
    ]);
    expect((await audits()).map((a) => a.detail)).toEqual([
      "start 2026-02-01, prospect, fee current",
      "start 2026-02-01, terminated",
      "start 2026-02-01, terminated, fee unknown",
    ]);
  });

  it("setCppProgram strict refuses terminated; expect refuses a record that changed; the executor refuses a forged terminate", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Cee" });
    const strict = await setCppProgram(claude(admin), m.id, { start: null, status: "terminated" }, { strict: true });
    expect(strict.ok).toBe(false);
    expect((strict as { error: string }).error).toMatch(/^Terminating a CPP contract disables the member's login/);
    expect(
      await setCppProgram(claude(admin), m.id, { start: null, status: "inactive", fee: null }, { strict: true, expect: { start: null, status: "active", fee: "current" } }),
    ).toEqual({ ok: false, error: "Changed since this was requested. Ask Claude again." });
    const forged = { memberId: m.id, start: null, status: "terminated", fee: null, from: { start: null, status: "active", fee: null } };
    expect((await memberExecutors.member_set_cpp_program.validate(forged, claude(admin))).ok).toBe(false);
    expect((await memberExecutors.member_set_cpp_program.run(forged, claude(admin))).ok).toBe(false);
    // An input without its from snapshot is refused.
    expect((await memberExecutors.member_set_cpp_program.validate({ memberId: m.id, start: null, status: "inactive", fee: null }, claude(admin))).ok).toBe(false);
    expect((await row(m.id)).cpp_status).toBe("active");
    expect(await events(m.id)).toEqual([]);
  });

  it("cpp program approval: a fee status changed after validate → fails with CHANGED, nothing written", async () => {
    const admin = await makeAdmin();
    const m = await makeMember({ name: "Mo" });
    const input = { memberId: m.id, start: null, status: "inactive", fee: null, from: { start: null, status: "active", fee: null } };
    const p = await proposeAction(claude(admin), "t7_member_set_cpp_program", input);
    expect(p.ok).toBe(true);
    await sql()`update members set cpp_fee_status = 'past_due' where id = ${m.id}`;
    const r = await decidePending(p.ok ? p.data!.id : "", admin, "approve");
    expect(r).toEqual({ ok: false, error: "Changed since this was requested. Ask Claude again." });
    expect((await row(m.id)).cpp_status).toBe("active");
  });
});
