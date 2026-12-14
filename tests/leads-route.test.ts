import { beforeEach, describe, expect, it, vi } from "vitest";

// Characterization tests for POST /api/admin/leads: pin today's web behavior (flash text and kind,
// redirects, lead_events rows) so the move to lib/admin/leads.ts can't change it.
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
import { COOKIE, sign } from "@/lib/session";
import { POST } from "@/app/api/admin/leads/route";
import { makeAdmin, makeLead, makeMember, resetDb } from "./helpers";

const SITE = "https://labb.test";

beforeEach(async () => {
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": "10.1.2.3" });
  scope.cookies = new Map();
});

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

async function post(fields: Record<string, string>) {
  const res = await POST(
    new Request(`${SITE}/api/admin/leads`, {
      method: "POST",
      headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "10.1.2.3" },
      body: new URLSearchParams(fields).toString(),
    }),
  );
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.pathname + loc.search;
}

const flash = () => {
  const raw = scope.cookies.get("labb_flash");
  return raw ? (JSON.parse(raw) as { msg: string; kind: string }) : null;
};

const events = (leadId: string) =>
  sql()<{ event: string; detail: string | null; actor_id: string | null; actor_name: string }[]>`
    select event, detail, actor_id, actor_name from lead_events where lead_id = ${leadId} order by id`;

const webAudits = () =>
  sql()<{ actor_id: string; actor_name: string; channel: string; entity: string; entity_id: string; action: string; detail: string | null }[]>`
    select actor_id, actor_name, channel, entity, entity_id, action, detail from admin_events order by id`;

const leadRow = async (id: string) => (await sql()<Record<string, unknown>[]>`select * from leads where id = ${id}`)[0];

async function setup() {
  const admin = await makeAdmin({ name: "Ann Admin" });
  await signIn(admin);
  const lead = await makeLead({ first_name: "Jane", last_name: "Doe", company: "Acme", status: "new", segment: "employer" });
  return { admin, lead };
}

describe("POST /api/admin/leads (web behavior)", () => {
  it("status: changes it, logs 'New to Contacted' under the admin's name, flashes ok", async () => {
    const { admin, lead } = await setup();
    expect(await post({ id: lead.id, action: "status", status: "contacted" })).toBe(`/admin/leads/${lead.id}`);
    expect(flash()).toMatchObject({ msg: "Status set to Contacted.", kind: "ok" });
    expect((await leadRow(lead.id)).status).toBe("contacted");
    expect(await events(lead.id)).toEqual([{ event: "status", detail: "New to Contacted", actor_id: admin.id, actor_name: "Ann Admin" }]);
  });

  it("status: unchanged or invalid sets no flash and writes nothing", async () => {
    const { lead } = await setup();
    for (const status of ["new", "bogus", ""]) {
      expect(await post({ id: lead.id, action: "status", status })).toBe(`/admin/leads/${lead.id}`);
    }
    expect(flash()).toBeNull();
    expect(await events(lead.id)).toEqual([]);
    expect(await webAudits()).toEqual([]);
  });

  it("note: logs the trimmed note, flashes ok; empty note does nothing", async () => {
    const { admin, lead } = await setup();
    expect(await post({ id: lead.id, action: "note", note: "   " })).toBe(`/admin/leads/${lead.id}`);
    expect(flash()).toBeNull();
    expect(await post({ id: lead.id, action: "note", note: "  Called, left a voicemail.  " })).toBe(`/admin/leads/${lead.id}`);
    expect(flash()).toMatchObject({ msg: "Note saved.", kind: "ok" });
    expect(await events(lead.id)).toEqual([{ event: "note", detail: "Called, left a voicemail.", actor_id: admin.id, actor_name: "Ann Admin" }]);
  });

  it("note: a note over 4000 chars is cut to 4000, not refused", async () => {
    const { lead } = await setup();
    await post({ id: lead.id, action: "note", note: "x".repeat(4100) });
    expect(flash()).toMatchObject({ msg: "Note saved.", kind: "ok" });
    const [e] = await events(lead.id);
    expect(e.detail).toBe("x".repeat(4000));
  });

  it("note: when the 4000th char is a space, the stored note keeps it (cut after trimming, as before)", async () => {
    const { lead } = await setup();
    const note = "  " + "x".repeat(3999) + " tail";
    await post({ id: lead.id, action: "note", note });
    expect(flash()).toMatchObject({ msg: "Note saved.", kind: "ok" });
    const [e] = await events(lead.id);
    expect(e.detail).toBe("x".repeat(3999) + " ");
    expect(e.detail).toHaveLength(4000);
  });

  it("segment: changes it with 'Employer to TPA' detail; unchanged or invalid does nothing", async () => {
    const { admin, lead } = await setup();
    await post({ id: lead.id, action: "segment", segment: "employer" });
    await post({ id: lead.id, action: "segment", segment: "nope" });
    expect(flash()).toBeNull();
    await post({ id: lead.id, action: "segment", segment: "tpa" });
    expect(flash()).toMatchObject({ msg: "Segment changed to TPA.", kind: "ok" });
    expect((await leadRow(lead.id)).segment).toBe("tpa");
    expect(await events(lead.id)).toEqual([{ event: "segment", detail: "Employer to TPA", actor_id: admin.id, actor_name: "Ann Admin" }]);
  });

  it("pass: to a clinic partner, logs passed + partner_emailed, flashes the no-email error text", async () => {
    const { admin, lead } = await setup();
    const partner = await makeMember({ name: "Pat Lee", email: "pat@clinic.example.test" });
    await sql()`update members set clinic = 'Clinic X' where id = ${partner.id}`;
    expect(await post({ id: lead.id, action: "pass", partner: partner.id })).toBe(`/admin/leads/${lead.id}`);
    expect(flash()).toMatchObject({
      msg: "Lead passed to Clinic X (Pat Lee). Email isn't set up, so let them know it's in their CPP login.",
      kind: "error",
    });
    const row = await leadRow(lead.id);
    expect(row).toMatchObject({ owner: "partner", partner_id: partner.id, passed_by: admin.id });
    expect(row.passed_at).toBeInstanceOf(Date);
    expect(await events(lead.id)).toEqual([
      { event: "passed", detail: "Clinic X (Pat Lee)", actor_id: admin.id, actor_name: "Ann Admin" },
      { event: "partner_emailed", detail: "Email not sent to pat@clinic.example.test (email not configured)", actor_id: admin.id, actor_name: "Ann Admin" },
    ]);
  });

  it("pass: a partner with no clinic is labelled by name", async () => {
    const { lead } = await setup();
    const partner = await makeMember({ name: "Solo Partner" });
    await post({ id: lead.id, action: "pass", partner: partner.id });
    expect(flash()!.msg).toBe("Lead passed to Solo Partner. Email isn't set up, so let them know it's in their CPP login.");
    expect((await events(lead.id))[0].detail).toBe("Solo Partner");
  });

  it("pass: a disabled member or an admin is refused with an error flash", async () => {
    const { lead, admin } = await setup();
    const disabled = await makeMember({ status: "disabled" });
    for (const partner of [disabled.id, admin.id]) {
      scope.cookies.delete("labb_flash");
      expect(await post({ id: lead.id, action: "pass", partner })).toBe(`/admin/leads/${lead.id}`);
      expect(flash()).toMatchObject({ msg: "Choose an active CPP member.", kind: "error" });
    }
    expect((await leadRow(lead.id)).owner).toBe("labb");
    expect(await events(lead.id)).toEqual([]);
  });

  it("pass: a malformed partner id flashes the friendly error (not a 500) and changes nothing", async () => {
    const { lead } = await setup();
    for (const partner of ["not-a-uuid", ""]) {
      scope.cookies.delete("labb_flash");
      expect(await post({ id: lead.id, action: "pass", partner })).toBe(`/admin/leads/${lead.id}`);
      expect(flash()).toMatchObject({ msg: "Choose an active CPP member.", kind: "error" });
    }
    expect((await leadRow(lead.id)).owner).toBe("labb");
    expect(await events(lead.id)).toEqual([]);
    expect(await webAudits()).toEqual([]);
  });

  it("return: passes a partner lead back to Labb; on a Labb lead it does nothing", async () => {
    const { admin, lead } = await setup();
    await post({ id: lead.id, action: "return" });
    expect(flash()).toBeNull();
    expect(await events(lead.id)).toEqual([]);

    const partner = await makeMember();
    await post({ id: lead.id, action: "pass", partner: partner.id });
    scope.cookies.delete("labb_flash");
    await post({ id: lead.id, action: "return" });
    expect(flash()).toMatchObject({ msg: "Lead passed back to Labb.", kind: "ok" });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", partner_id: null });
    expect((await events(lead.id)).at(-1)).toEqual({ event: "returned", detail: null, actor_id: admin.id, actor_name: "Ann Admin" });
  });

  it("archive / unarchive: flash texts, events, and archiving twice logs twice", async () => {
    const { lead } = await setup();
    await post({ id: lead.id, action: "archive" });
    expect(flash()).toMatchObject({ msg: "Lead archived. It stays in the database and can be restored.", kind: "ok" });
    expect((await leadRow(lead.id)).archived).toBe(true);
    await post({ id: lead.id, action: "archive" });
    await post({ id: lead.id, action: "unarchive" });
    expect(flash()).toMatchObject({ msg: "Lead restored.", kind: "ok" });
    expect((await leadRow(lead.id)).archived).toBe(false);
    expect((await events(lead.id)).map((e) => [e.event, e.detail])).toEqual([
      ["archived", null],
      ["archived", null],
      ["unarchived", null],
    ]);
  });

  it("an unknown action redirects back and does nothing", async () => {
    const { lead } = await setup();
    expect(await post({ id: lead.id, action: "delete" })).toBe(`/admin/leads/${lead.id}`);
    expect(flash()).toBeNull();
    expect(await events(lead.id)).toEqual([]);
    expect(await leadRow(lead.id)).toBeTruthy();
  });

  it("redirects: bad id and missing lead go to the list; signed-out and non-admins go to login", async () => {
    const { lead } = await setup();
    expect(await post({ id: "abc", action: "status", status: "won" })).toBe("/admin/leads");
    expect(await post({ id: "999999", action: "status", status: "won" })).toBe("/admin/leads");
    expect(await post({ id: "999999", action: "delete" })).toBe("/admin/leads");
    expect(flash()).toBeNull();

    scope.cookies = new Map();
    expect(await post({ id: lead.id, action: "status", status: "won" })).toBe("/login?next=/admin/leads");
    await signIn(await makeMember());
    expect(await post({ id: lead.id, action: "status", status: "won" })).toBe("/login?next=/admin/leads");
    expect((await leadRow(lead.id)).status).toBe("new");
  });

  it("a cross-site post goes to the list and changes nothing", async () => {
    const { lead } = await setup();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.example", "cf-connecting-ip": "10.1.2.3" });
    expect(await post({ id: lead.id, action: "status", status: "won" })).toBe("/admin/leads");
    expect((await leadRow(lead.id)).status).toBe("new");
    expect(await events(lead.id)).toEqual([]);
  });
  it("signed-out AND cross-site still goes to login (auth is checked before same-origin)", async () => {
    const { lead } = await setup();
    scope.cookies = new Map();
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.example", "cf-connecting-ip": "10.1.2.3" });
    expect(await post({ id: lead.id, action: "status", status: "won" })).toBe("/login?next=/admin/leads");
    expect((await leadRow(lead.id)).status).toBe("new");
    expect(await events(lead.id)).toEqual([]);
  });

  it("status existing-client (main): sets existing_client, tags same-email leads, CRM customer; the next status clears it", async () => {
    const { admin, lead } = await setup();
    const twin = await makeLead({ email: lead.email.toUpperCase(), status: "new" });
    await post({ id: lead.id, action: "status", status: "existing-client" });
    expect(flash()).toMatchObject({ msg: "Status set to Existing client.", kind: "ok" });
    expect(await leadRow(lead.id)).toMatchObject({ status: "existing-client", existing_client: true });
    expect(await leadRow(twin.id)).toMatchObject({ status: "existing-client", existing_client: true });
    expect(await events(twin.id)).toEqual([
      { event: "existing-client", detail: `Tagged as an existing client along with lead #${lead.id} (same email)`, actor_id: admin.id, actor_name: "Ann Admin" },
    ]);
    const [p] = await sql()<{ stage: string }[]>`select stage from crm_people where key = ${lead.email.toLowerCase()}`;
    expect(p.stage).toBe("customer");
    await post({ id: lead.id, action: "status", status: "contacted" });
    expect(await leadRow(lead.id)).toMatchObject({ status: "contacted", existing_client: false });
  });

  it("pass clears accepted_at, accepted_by and meeting_host; return clears accepted_at and accepted_by (main)", async () => {
    const { admin, lead } = await setup();
    const partner = await makeMember();
    await sql()`update leads set accepted_at = now(), accepted_by = ${admin.id}, meeting_host = ${admin.id} where id = ${lead.id}`;
    await post({ id: lead.id, action: "pass", partner: partner.id });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "partner", accepted_at: null, accepted_by: null, meeting_host: null });
    await sql()`update leads set accepted_at = now(), accepted_by = ${admin.id}, meeting_host = ${admin.id} where id = ${lead.id}`;
    await post({ id: lead.id, action: "return" });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", accepted_at: null, accepted_by: null, meeting_host: admin.id });
  });

  it("back: an /admin/ path is the redirect; anything else falls back to the lead (main)", async () => {
    const { lead } = await setup();
    expect(await post({ id: lead.id, action: "note", note: "hi", back: "/admin/leads?status=open" })).toBe("/admin/leads?status=open");
    expect(await post({ id: lead.id, action: "note", note: "hi", back: "https://evil.example/x" })).toBe(`/admin/leads/${lead.id}`);
  });

  it("a repeated action field uses the last one (main's getAll parsing)", async () => {
    const { lead } = await setup();
    const res = await POST(
      new Request(`${SITE}/api/admin/leads`, {
        method: "POST",
        headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "10.1.2.3" },
        body: `id=${lead.id}&action=archive&action=status&status=won`,
      }),
    );
    expect(res.status).toBe(303);
    expect(await leadRow(lead.id)).toMatchObject({ status: "won", archived: false });
  });

  it("each web write adds one channel 'web' audit row; no-ops add none", async () => {
    const { admin, lead } = await setup();
    const partner = await makeMember({ name: "Pat Lee" });
    const noops: Record<string, string>[] = [
      { action: "status", status: "new" },
      { action: "note", note: "" },
      { action: "segment", segment: "employer" },
      { action: "return" },
      { action: "delete" },
    ];
    for (const f of noops) await post({ id: lead.id, ...f });
    expect(await webAudits()).toEqual([]);
    const writes: [Record<string, string>, string][] = [
      [{ action: "status", status: "won" }, "status"],
      [{ action: "note", note: "hi" }, "note"],
      [{ action: "segment", segment: "tpa" }, "segment"],
      [{ action: "pass", partner: partner.id }, "passed"],
      [{ action: "return" }, "returned"],
      [{ action: "archive" }, "archived"],
      [{ action: "unarchive" }, "unarchived"],
    ];
    for (const [f, action] of writes) {
      const before = (await webAudits()).length;
      await post({ id: lead.id, ...f });
      const after = await webAudits();
      expect(after.length).toBe(before + 1);
      expect(after.at(-1)).toMatchObject({ actor_id: admin.id, actor_name: "Ann Admin", channel: "web", entity: "lead", entity_id: lead.id, action });
    }
  });
});
