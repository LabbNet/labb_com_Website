import { beforeEach, describe, expect, it, vi } from "vitest";

// The approvals route and pages read cookies()/headers() from next/headers. Back them with per-test state.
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
import type { AdminCtx } from "@/lib/admin/context";
import { decidePending, getPending, listPending, proposeAction, registerExecutor } from "@/lib/pending";
import { POST as approvalsPost } from "@/app/api/admin/approvals/route";
import ApprovalPage from "@/app/admin/approvals/[id]/page";
import ApprovalsList from "@/app/admin/approvals/page";
import nextConfig from "@/next.config";
import { makeAdmin, makeMember, resetDb } from "./helpers";
import { renderServer } from "./renderServer";

const SITE = "https://labb.test";

// Test executor. Its behaviour is driven by these flags, reset before each test.
const t = {
  count: 0,
  failValidate: false,
  validateThrows: false,
  runThrows: false,
  runFails: false,
  delayMs: 0,
  summaryOverride: null as string | null,
  mutateInput: false,
  lastCtx: null as AdminCtx | null,
  lastInput: null as unknown,
};
registerExecutor("test_tool", {
  async validate(input) {
    if (t.validateThrows) throw new Error("validate exploded");
    if (t.failValidate) return { ok: false, error: "The lead changed since this was requested." };
    const name = (input as { name?: unknown })?.name;
    if (typeof name !== "string") return { ok: false, error: "name is required" };
    if (t.mutateInput) (input as { name: string }).name = "Mutated By Validate";
    return { ok: true, summary: t.summaryOverride ?? `Do the test thing for ${name}` };
  },
  async run(input, ctx) {
    if (t.delayMs) await new Promise((r) => setTimeout(r, t.delayMs));
    t.count++;
    t.lastCtx = ctx;
    t.lastInput = input;
    if (t.runThrows) throw new Error("secret-value-in-error boom");
    if (t.runFails) return { ok: false, error: "The partner is disabled." };
    return { ok: true, message: `Done for ${(input as { name: string }).name}.` };
  },
});

beforeEach(async () => {
  await resetDb();
  Object.assign(t, { count: 0, failValidate: false, validateThrows: false, runThrows: false, runFails: false, delayMs: 0, summaryOverride: null, mutateInput: false, lastCtx: null, lastInput: null });
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": "10.9.8.7" });
  scope.cookies = new Map();
});

const claudeCtx = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });

async function propose(m: Member, input: unknown = { name: "Jane Doe" }) {
  const r = await proposeAction(claudeCtx(m), "test_tool", input);
  if (!r.ok) throw new Error(r.error);
  return r.data!;
}

const statusOf = async (id: string) => (await getPending(id))?.status;
const auditRows = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string; action: string; detail: string }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events where action <> 'proposed' order by id`;

// Temporarily make admin_events refuse one pending_action audit action, to prove the status change it
// belongs to rolls back with it. Scoped to entity 'pending_action' and dropped right after.
async function withAuditRefused<T>(action: string, fn: () => Promise<T>): Promise<T> {
  const name = `t5_refuse_${action}`;
  await sql().unsafe(`alter table admin_events add constraint ${name} check (entity <> 'pending_action' or action <> '${action}') not valid`);
  try {
    return await fn();
  } finally {
    await sql().unsafe(`alter table admin_events drop constraint if exists ${name}`);
  }
}

// Temporarily make the COMMIT fail (a deferred constraint trigger) for this admin's pending rows matching
// `when`, to prove the audit row written in the same transaction rolls back too. Dropped right after.
async function withCommitRefused<T>(actorId: string, when: string, fn: () => Promise<T>): Promise<T> {
  const name = `t5_refuse_commit_${actorId.replace(/-/g, "").slice(0, 12)}`;
  await sql().unsafe(`create function ${name}() returns trigger language plpgsql as $$
    begin
      if NEW.actor_id = '${actorId}' and (${when}) then raise exception 'refused at commit'; end if;
      return NEW;
    end $$`);
  await sql().unsafe(`create constraint trigger ${name} after insert or update on admin_pending_actions
    deferrable initially deferred for each row execute function ${name}()`);
  try {
    return await fn();
  } finally {
    await sql().unsafe(`drop trigger if exists ${name} on admin_pending_actions`);
    await sql().unsafe(`drop function if exists ${name}()`);
  }
}

describe("registerExecutor", () => {
  it("throws when the same tool is registered twice", () => {
    expect(() => registerExecutor("test_tool", { validate: async () => ({ ok: true, summary: "x" }), run: async () => ({ ok: true, message: "x" }) })).toThrow();
  });
});

describe("proposeAction", () => {
  it("stores a pending row that expires in 30 minutes and links to the approval page", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    expect(p.url).toBe(`${SITE}/admin/approvals/${p.id}`);
    expect(p.summary).toBe("Do the test thing for Jane Doe");
    const row = await getPending(p.id);
    expect(row).toMatchObject({ id: p.id, actor_id: admin.id, actor_name: admin.name, tool: "test_tool", status: "pending", input: { name: "Jane Doe" }, result: null });
    const mins = (new Date(row!.expires_at).getTime() - new Date(row!.created_at).getTime()) / 60_000;
    expect(mins).toBeCloseTo(30, 3);
    expect(new Date(p.expiresAt).getTime()).toBe(new Date(row!.expires_at).getTime());
    expect(t.count).toBe(0);
  });

  it("refuses input that fails validation, and unknown tools, without storing anything", async () => {
    const admin = await makeAdmin();
    const bad = await proposeAction(claudeCtx(admin), "test_tool", { nope: 1 });
    expect(bad).toEqual({ ok: false, error: "name is required" });
    const unknown = await proposeAction(claudeCtx(admin), "no_such_tool", { name: "x" });
    expect(unknown.ok).toBe(false);
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from admin_pending_actions`;
    expect(n).toBe(0);
  });
});

describe("decidePending", () => {
  it("approve by the same admin runs once with the stored input and a claude ctx", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    const p = await propose(admin);
    const r = await decidePending(p.id, admin, "approve", "10.1.2.3");
    expect(r).toEqual({ ok: true, message: "Done for Jane Doe.", data: { status: "approved", result: "Done for Jane Doe." } });
    expect(t.count).toBe(1);
    expect(t.lastInput).toEqual({ name: "Jane Doe" });
    expect(t.lastCtx).toEqual({ actor: { id: admin.id, name: "Ann Admin", email: admin.email }, channel: "claude", ip: "10.1.2.3" });
    const row = await getPending(p.id);
    expect(row).toMatchObject({ status: "approved", result: "Done for Jane Doe." });
    expect(row!.decided_at).not.toBeNull();
    expect(await auditRows()).toEqual([
      { actor_id: admin.id, channel: "claude", entity: "pending_action", entity_id: p.id, action: "approved", detail: "test_tool" },
    ]);
  });

  it("approve twice: the second fails and the executor stays at 1", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    expect((await decidePending(p.id, admin, "approve")).ok).toBe(true);
    const again = await decidePending(p.id, admin, "approve");
    expect(again).toEqual({ ok: false, error: "This request was already decided, has expired, or belongs to another admin." });
    expect(t.count).toBe(1);
    expect(await auditRows()).toHaveLength(1);
  });

  it("two concurrent approvals run the executor exactly once", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.delayMs = 50;
    const results = await Promise.all([decidePending(p.id, admin, "approve"), decidePending(p.id, admin, "approve"), decidePending(p.id, admin, "approve")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(t.count).toBe(1);
    expect(await statusOf(p.id)).toBe("approved");
  });

  it("refuses a different admin and leaves the request for its owner", async () => {
    const owner = await makeAdmin();
    const other = await makeAdmin();
    const p = await propose(owner);
    const r = await decidePending(p.id, other, "approve");
    expect(r.ok).toBe(false);
    expect(t.count).toBe(0);
    expect((await decidePending(p.id, other, "cancel")).ok).toBe(false);
    expect(await statusOf(p.id)).toBe("pending");
    expect(await auditRows()).toEqual([]);
    expect((await decidePending(p.id, owner, "approve")).ok).toBe(true);
    expect(t.count).toBe(1);
  });

  it("refuses after expires_at and reads the row as expired", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    await sql()`update admin_pending_actions set expires_at = now() - interval '1 second' where id = ${p.id}`;
    expect((await decidePending(p.id, admin, "approve")).ok).toBe(false);
    expect((await decidePending(p.id, admin, "cancel")).ok).toBe(false);
    expect(t.count).toBe(0);
    expect(await statusOf(p.id)).toBe("expired");
  });

  it("re-validates the stored input at approval time: failure marks it failed and never runs", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.failValidate = true;
    const r = await decidePending(p.id, admin, "approve");
    expect(r).toEqual({ ok: false, error: "The lead changed since this was requested." });
    expect(t.count).toBe(0);
    expect(await getPending(p.id)).toMatchObject({ status: "failed", result: "The lead changed since this was requested." });
    expect((await auditRows()).map((a) => a.action)).toEqual(["failed"]);
    expect((await decidePending(p.id, admin, "approve")).ok).toBe(false);
  });

  it("a run that returns an error marks the row failed with that error", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.runFails = true;
    const r = await decidePending(p.id, admin, "approve");
    expect(r).toEqual({ ok: false, error: "The partner is disabled." });
    expect(await getPending(p.id)).toMatchObject({ status: "failed", result: "The partner is disabled." });
    expect((await auditRows()).map((a) => a.action)).toEqual(["failed"]);
  });

  it("a run that throws marks the row failed with a generic message, not approved", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin, { name: "Secret Input" });
    t.runThrows = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await decidePending(p.id, admin, "approve");
    expect(r.ok).toBe(false);
    const row = await getPending(p.id);
    expect(row!.status).toBe("failed");
    expect(row!.result).toBeTruthy();
    expect(row!.result).not.toContain("boom");
    expect((await auditRows()).map((a) => a.action)).toEqual(["failed"]);
    expect(err).toHaveBeenCalled();
    expect(JSON.stringify(err.mock.calls)).not.toContain("Secret Input");
    err.mockRestore();
  });

  it("a validate that throws also marks the row failed", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.validateThrows = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await decidePending(p.id, admin, "approve")).ok).toBe(false);
    expect(await statusOf(p.id)).toBe("failed");
    expect(t.count).toBe(0);
    err.mockRestore();
  });

  it("cancel marks it cancelled and never runs", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    const r = await decidePending(p.id, admin, "cancel", "10.1.2.3");
    expect(r).toEqual({ ok: true, message: "Cancelled.", data: { status: "cancelled", result: null } });
    expect(t.count).toBe(0);
    expect(await statusOf(p.id)).toBe("cancelled");
    expect(await auditRows()).toEqual([
      { actor_id: admin.id, channel: "claude", entity: "pending_action", entity_id: p.id, action: "cancelled", detail: "test_tool" },
    ]);
    expect((await decidePending(p.id, admin, "approve")).ok).toBe(false);
    expect(t.count).toBe(0);
  });

  it("refuses a row whose tool has no executor, leaving it pending", async () => {
    const admin = await makeAdmin();
    const [row] = await sql()<{ id: string }[]>`
      insert into admin_pending_actions (actor_id, tool, input, summary, expires_at)
      values (${admin.id}, 'gone_tool', ${sql().json({ a: 1 })}, 'Gone', now() + interval '30 minutes') returning id`;
    const r = await decidePending(row.id, admin, "approve");
    expect(r.ok).toBe(false);
    expect(await statusOf(row.id)).toBe("pending");
  });

  it("does not run when the summary changed since it was shown, and says what it is now", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.summaryOverride = "Do the test thing for Someone Else";
    const r = await decidePending(p.id, admin, "approve");
    const msg = "The details changed since Claude asked (now: Do the test thing for Someone Else). Ask Claude to request it again.";
    expect(r).toEqual({ ok: false, error: msg });
    expect(t.count).toBe(0);
    expect(await getPending(p.id)).toMatchObject({ status: "failed", result: msg });
    expect((await auditRows()).map((a) => a.action)).toEqual(["failed"]);
  });

  it("runs the stored input even if validate mutates the object it was given", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    t.mutateInput = true;
    const r = await decidePending(p.id, admin, "approve");
    expect(r.ok).toBe(true);
    expect(t.count).toBe(1);
    expect(t.lastInput).toEqual({ name: "Jane Doe" });
  });

  it("stores no proposal when its audit row can't be written", async () => {
    const admin = await makeAdmin();
    await withAuditRefused("proposed", async () => {
      await expect(proposeAction(claudeCtx(admin), "test_tool", { name: "Jane Doe" })).rejects.toThrow();
    });
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from admin_pending_actions where actor_id = ${admin.id}`;
    expect(n).toBe(0);
  });

  it("leaves the request pending when the cancel audit can't be written", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    await withAuditRefused("cancelled", async () => {
      await expect(decidePending(p.id, admin, "cancel")).rejects.toThrow();
    });
    expect(await statusOf(p.id)).toBe("pending");
  });

  it("does not record a result without its audit row (approved or failed)", async () => {
    const admin = await makeAdmin();
    const a = await propose(admin);
    await withAuditRefused("approved", async () => {
      await expect(decidePending(a.id, admin, "approve")).rejects.toThrow();
    });
    expect(await getPending(a.id)).toMatchObject({ status: "approved", result: null });

    const f = await propose(admin, { name: "Other Person" });
    t.runFails = true;
    await withAuditRefused("failed", async () => {
      await expect(decidePending(f.id, admin, "approve")).rejects.toThrow();
    });
    expect(await getPending(f.id)).toMatchObject({ status: "approved", result: null });
    expect(await auditRows()).toEqual([]);
  });

  it("writes no audit row when the change it records fails to commit", async () => {
    const admin = await makeAdmin();
    await withCommitRefused(admin.id, "TG_OP = 'INSERT'", async () => {
      await expect(proposeAction(claudeCtx(admin), "test_tool", { name: "Jane Doe" })).rejects.toThrow();
    });
    const c = await propose(admin);
    await withCommitRefused(admin.id, "NEW.status = 'cancelled'", async () => {
      await expect(decidePending(c.id, admin, "cancel")).rejects.toThrow();
    });
    const a = await propose(admin, { name: "Other Person" });
    await withCommitRefused(admin.id, "NEW.result is not null", async () => {
      await expect(decidePending(a.id, admin, "approve")).rejects.toThrow();
    });
    expect(await getPending(c.id)).toMatchObject({ status: "pending" });
    expect(await getPending(a.id)).toMatchObject({ status: "approved", result: null });
    const rows = await sql()<{ action: string }[]>`select action from admin_events where actor_id = ${admin.id} order by id`;
    expect(rows.map((r) => r.action)).toEqual(["proposed", "proposed"]);
  });

  it("treats a malformed id as not found instead of throwing", async () => {
    const admin = await makeAdmin();
    expect(await getPending("not-a-uuid")).toBeNull();
    expect((await decidePending("not-a-uuid", admin, "approve")).ok).toBe(false);
  });
});

describe("listPending", () => {
  it("lists only the admin's open requests, newest first", async () => {
    const a = await makeAdmin();
    const b = await makeAdmin();
    const p1 = await propose(a, { name: "One" });
    const p2 = await propose(a, { name: "Two" });
    const expired = await propose(a, { name: "Old" });
    const done = await propose(a, { name: "Done" });
    await propose(b, { name: "Theirs" });
    await sql()`update admin_pending_actions set expires_at = now() - interval '1 minute' where id = ${expired.id}`;
    await decidePending(done.id, a, "cancel");
    const rows = await listPending(a.id);
    expect(rows.map((r) => r.id)).toEqual([p2.id, p1.id]);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
  });
});

// ---- Web: route and pages ----

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

const form = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${SITE}/api/admin/approvals`, {
    method: "POST",
    headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "10.9.8.7", ...headers },
    body: new URLSearchParams(fields).toString(),
  });

describe("POST /api/admin/approvals", () => {
  it("approves with the stored input only and redirects back to the request", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    const res = await approvalsPost(form({ id: p.id, decision: "approve", input: JSON.stringify({ name: "Evil" }), tool: "other" }));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe(`/admin/approvals/${p.id}`);
    expect(t.count).toBe(1);
    expect(t.lastInput).toEqual({ name: "Jane Doe" });
    expect(t.lastCtx).toMatchObject({ channel: "claude", ip: "10.9.8.7" });
  });

  it("cancels", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    await approvalsPost(form({ id: p.id, decision: "cancel" }));
    expect(await statusOf(p.id)).toBe("cancelled");
  });

  it("an admin made a reader or a rep since proposing can't approve (role admin is required, as main's requireAdmin)", async () => {
    for (const role of ["reader", "rep"]) {
      const admin = await makeAdmin();
      const p = await propose(admin);
      await sql()`update members set role = ${role} where id = ${admin.id}`;
      await signIn({ ...admin, role: role as Member["role"] });
      const res = await approvalsPost(form({ id: p.id, decision: "approve" }));
      expect(new URL(res.headers.get("location")!).pathname, role).toBe("/login");
      expect(await statusOf(p.id)).toBe("pending");
    }
    expect(t.count).toBe(0);
  });

  it("rejects any other decision value", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    const res = await approvalsPost(form({ id: p.id, decision: "approved" }));
    expect(res.status).toBe(303);
    expect(await statusOf(p.id)).toBe("pending");
    expect(t.count).toBe(0);
  });

  it("does nothing for a cross-site post", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.example", "cf-connecting-ip": "10.9.8.7" });
    await approvalsPost(form({ id: p.id, decision: "approve" }, { origin: "https://evil.example" }));
    expect(t.count).toBe(0);
    expect(await statusOf(p.id)).toBe("pending");
  });

  it("does nothing for a non-admin or a signed-out visitor", async () => {
    const admin = await makeAdmin();
    const p = await propose(admin);
    const res = await approvalsPost(form({ id: p.id, decision: "approve" }));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    const m = await makeMember();
    await signIn(m);
    await approvalsPost(form({ id: p.id, decision: "approve" }));
    expect(t.count).toBe(0);
    expect(await statusOf(p.id)).toBe("pending");
  });

  it("does nothing when another admin posts", async () => {
    const owner = await makeAdmin();
    const other = await makeAdmin();
    await signIn(other);
    const p = await propose(owner);
    await approvalsPost(form({ id: p.id, decision: "approve" }));
    expect(t.count).toBe(0);
    expect(await statusOf(p.id)).toBe("pending");
  });
});

describe("approval pages", () => {
  // The pages include main's AdminBar, an async server component (it checks superadmin); renderServer awaits it,
  // so the whole page renders, admin bar included.
  const renderOne = async (id: string) => renderServer(ApprovalPage({ params: Promise.resolve({ id }) }));
  const renderList = async () => renderServer(ApprovalsList());

  it("shows the summary, requester, time left, tool and escaped input with Approve and Cancel", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    await signIn(admin);
    const p = await propose(admin, { name: "<script>alert(1)</script>" });
    const html = await renderOne(p.id);
    expect(html).toContain("Ann Admin");
    expect(html).toContain("test_tool");
    expect(html).toMatch(/\d+ min/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('action="/api/admin/approvals"');
    expect(html).toContain('value="approve"');
    expect(html).toContain('value="cancel"');
    // main's async AdminBar rendered too: the Settings tabs, without the superadmin-only Admin users link.
    expect(html).toContain("Labb admin");
    expect(html).toContain('href="/admin/approvals"');
    expect(html).not.toContain('href="/admin/access"');
  });

  it("tells another admin only the requester can approve, with no buttons", async () => {
    const owner = await makeAdmin({ name: "Ann Admin" });
    const other = await makeAdmin();
    await signIn(other);
    const p = await propose(owner);
    const html = await renderOne(p.id);
    expect(html).toContain("Only Ann Admin can approve this.");
    expect(html).not.toContain("<form action=\"/api/admin/approvals\"");
    expect(html).not.toContain('value="approve"');
  });

  it("shows an expired request as expired with no buttons", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    await sql()`update admin_pending_actions set expires_at = now() - interval '1 minute' where id = ${p.id}`;
    const html = await renderOne(p.id);
    expect(html).toMatch(/[Ee]xpired/);
    expect(html).not.toContain('value="approve"');
  });

  it("says an approved request with no recorded outcome was not confirmed", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    await sql()`update admin_pending_actions set status = 'approved', decided_at = now(), result = null where id = ${p.id}`;
    const html = await renderOne(p.id);
    expect(html).toContain("Approved, outcome not recorded. Check the record before trying again.");
    expect(html).not.toContain("Approved and done");
    expect(html).not.toContain('value="approve"');
  });

  it("says approved and done when the outcome was recorded", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const p = await propose(admin);
    await decidePending(p.id, admin, "approve");
    const html = await renderOne(p.id);
    expect(html).toContain("Approved and done");
    expect(html).toContain("Done for Jane Doe.");
  });

  it("lists the admin's open requests", async () => {
    const admin = await makeAdmin();
    const other = await makeAdmin();
    await signIn(admin);
    const mine = await propose(admin, { name: "Mine" });
    const theirs = await propose(other, { name: "Theirs" });
    const html = await renderList();
    expect(html).toContain(`/admin/approvals/${mine.id}`);
    expect(html).toContain("Do the test thing for Mine");
    expect(html).not.toContain(theirs.id);
  });

  it("sends frame-ancestors 'none' on /admin/approvals and its children", async () => {
    const rules = await nextConfig.headers!();
    for (const source of ["/admin/approvals", "/admin/approvals/:path*"]) {
      const rule = rules.find((r) => r.source === source);
      expect(rule, source).toBeTruthy();
      const h = Object.fromEntries(rule!.headers.map((x) => [x.key.toLowerCase(), x.value]));
      expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
      expect(h["x-frame-options"]).toBe("DENY");
    }
  });
});
