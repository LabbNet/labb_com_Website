import "server-only";
import { createToken, EMAIL_RE, USERNAME_RE } from "@/lib/auth";
import { sql } from "@/lib/db";
import { sendInvite } from "@/lib/invites";
import { mailProviders } from "@/lib/mail";
import { quotesFor, type Quote } from "@/lib/quotes";
import { absoluteUrl } from "@/lib/site";
import { clampLimit } from "@/lib/admin/leads";
import { audit, fail, memberEvent, ok, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import type { Executor } from "@/lib/pending";

// Member reads and writes shared by the web admin (app/api/admin/members, .../members/cpp) and the
// MCP tools. Every write logs member_events as the web admin always has, plus one admin_events row.
// createResetLink and setMemberRole are web only: no tool may reset a password or change admin access.

export const MEMBER_NOT_FOUND = "Member not found.";
export const NO_MAIL = "Email isn't set up. Do this from /admin/members.";
const BAD_DATE = "Enter the start date as a full date.";

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

/** YYYY-MM-DD that is a real calendar day. */
function isDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(2000, Number(m[2]) - 1, Number(m[3])));
  d.setUTCFullYear(Number(m[1]));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** A start date as given: trimmed, and blank or whitespace-only means none. */
const startDay = (v: unknown): string | null => (typeof v === "string" ? v.trim() || null : null);

// ---- Reads ----

export type MemberSummary = {
  id: string; username: string; email: string; name: string; clinic: string | null;
  role: "member" | "admin" | "learner"; status: "invited" | "active" | "disabled";
  created_at: Date; last_login_at: Date | null;
  cpp_status: "active" | "inactive"; cpp_start_date: string | null; contracts: number;
};

export type MemberSearch = { q?: string; role?: string; status?: string; cpp?: string; limit?: number };

const ROLES = ["member", "admin", "learner"];
const STATUSES = ["invited", "active", "disabled"];

/** Members newest-first within the web list's order. Throws on an unknown role, status or cpp filter. */
export async function searchMembers(s: MemberSearch = {}): Promise<MemberSummary[]> {
  const q = (s.q ?? "").trim().toLowerCase().slice(0, 80);
  const role = s.role ?? "";
  const status = s.status ?? "";
  const cpp = s.cpp ?? "";
  if (role && !ROLES.includes(role)) throw new Error("role must be member, admin or learner.");
  if (status && !STATUSES.includes(status)) throw new Error("status must be invited, active or disabled.");
  if (cpp && cpp !== "active" && cpp !== "inactive") throw new Error("cpp must be active or inactive.");
  const like = `%${q}%`;
  return sql()<MemberSummary[]>`
    select id, username, email, name, clinic, role, status, created_at, last_login_at, cpp_status,
      to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date,
      (select count(*)::int from member_contracts c where c.member_id = members.id) as contracts
    from members
    where (${q} = '' or lower(name) like ${like} or lower(email) like ${like} or lower(username) like ${like} or lower(coalesce(clinic, '')) like ${like})
      and (${role} = '' or role = ${role})
      and (${status} = '' or status = ${status})
      and (${cpp} = '' or (role = 'member' and cpp_status = ${cpp}))
    order by status = 'disabled', status <> 'invited', lower(name)
    limit ${clampLimit(s.limit)}`;
}

export type MemberDetail = {
  member: MemberSummary & { phone: string | null; city: string | null; state: string | null; cpp_status_changed_at: Date | null };
  events: { event: string; detail: string | null; actor_name: string | null; created_at: Date }[];
  contracts: { id: string; filename: string; size_bytes: number; note: string | null; uploaded_at: Date }[];
  quotes: Quote[];
  leadsPassed: number;
};

/** A member as the admin page shows it (no password hash, no tokens, no contract bytes), or null. */
export async function getMemberDetail(id: string): Promise<MemberDetail | null> {
  if (!isUuid(id)) return null;
  const db = sql();
  const [member] = await db<MemberDetail["member"][]>`
    select id, username, email, name, clinic, phone, city, state, role, status, created_at, last_login_at, cpp_status,
      to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_status_changed_at,
      (select count(*)::int from member_contracts c where c.member_id = members.id) as contracts
    from members where id = ${id}`;
  if (!member) return null;
  const [events, contracts, quotes, [{ n }]] = await Promise.all([
    db<MemberDetail["events"]>`
      select e.event, e.detail, a.name as actor_name, e.created_at
      from member_events e left join members a on a.id = e.actor_id
      where e.member_id = ${id} and e.event <> 'login' order by e.created_at desc, e.id desc limit 40`,
    db<MemberDetail["contracts"]>`
      select id, filename, size_bytes, note, uploaded_at from member_contracts where member_id = ${id} order by uploaded_at desc`,
    quotesFor({ memberId: id }),
    db<{ n: number }[]>`select count(*)::int as n from leads where partner_id = ${id}`,
  ]);
  return { member, events, contracts, quotes, leadsPassed: n };
}

// ---- Writes ----

type Locked = {
  id: string; email: string; name: string; username: string; clinic: string | null; role: string; status: string;
  has_password: boolean; cpp_status: "active" | "inactive"; cpp_start_date: string | null;
};

/**
 * Reads and locks a member for the rest of the transaction. `for no key update` (not `for update`):
 * member_events and member_tokens inserts take a key-share lock on this row through their foreign key,
 * and createToken runs on its own connection, so a stronger lock would wait on itself.
 */
async function lockMember(tx: Db, id: string): Promise<Locked | null> {
  if (!isUuid(id)) return null;
  const [m] = await tx<Locked[]>`
    select id, email, name, username, clinic, role, status, password_hash is not null as has_password,
      cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date
    from members where id = ${id} for no key update`;
  return m ?? null;
}

const adminMsg = (name: string) => `${name} is a Labb admin. Change admin accounts from /admin/members.`;
const dupEmailMsg = (name: string, email: string) =>
  `${name} already has an account with ${email}. Open them in the list below instead of adding them again.`;
const badUsernameMsg = (u: string) =>
  `The username "${u}" isn't valid. Use 3 to 40 lowercase letters, numbers, dots, dashes or underscores, or leave it blank.`;
const takenUsernameMsg = (u: string, name: string) => `The username "${u}" is taken by ${name}. Enter a different username, or leave it blank.`;

export type MemberCreate = {
  name: string;
  email: string;
  clinic?: string | null;
  role: "member" | "admin";
  /** Blank builds one from the email. The web route drops a browser-autofilled copy of the admin's own. */
  username?: string;
  cppStart?: string | null;
};

type CreateFields = { name: string; email: string; clinic: string | null; role: "member" | "admin"; typed: string; cppStart: string | null };

/** Normalizes like the web form (trim, cut to the form's lengths, lowercase email) and validates. */
function createFields(i: MemberCreate): CreateFields | { error: string } {
  const name = String(i.name ?? "").trim().slice(0, 120);
  const email = String(i.email ?? "").trim().slice(0, 160).toLowerCase();
  const clinic = String(i.clinic ?? "").trim().slice(0, 160) || null;
  const role = i.role === "admin" ? "admin" : "member";
  const typed = String(i.username ?? "").trim().slice(0, 40).toLowerCase().trim();
  const cppStart = startDay(i.cppStart);
  if (!name || !EMAIL_RE.test(email)) return { error: `Enter a name and a valid email address (received "${email || "blank"}").` };
  return { name, email, clinic, role, typed, cppStart };
}

/** Why the account can't be created as given, or null. Checks run in the web form's order. */
async function createConflict(db: Db, f: CreateFields): Promise<string | null> {
  const [byEmail] = await db<{ name: string }[]>`select name from members where lower(email) = ${f.email} limit 1`;
  if (byEmail) return dupEmailMsg(byEmail.name, f.email);
  if (f.typed) {
    if (!USERNAME_RE.test(f.typed)) return badUsernameMsg(f.typed);
    const [byUser] = await db<{ name: string }[]>`select name from members where lower(username) = ${f.typed} limit 1`;
    if (byUser) return takenUsernameMsg(f.typed, byUser.name);
  }
  // The web form only sends YYYY-MM-DD; an impossible day (Feb 30) used to fail in the database.
  if (f.cppStart && !isDay(f.cppStart)) return BAD_DATE;
  return null;
}

const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === "23505";

/**
 * Creates the account and sends the setup invite. With no mail set up the result carries `setupLink`
 * (the web shows it once); the MCP executor never passes it on. `requireMail` refuses before any write
 * when no mail provider is configured.
 */
export async function createMember(
  ctx: AdminCtx,
  i: MemberCreate,
  opts: { requireMail?: boolean } = {},
): Promise<Result<{ id: string; emailed: boolean; setupLink?: string }>> {
  const f = createFields(i);
  if ("error" in f) return fail(f.error);
  let created: { id: string; email: string; name: string; username: string } | string;
  try {
    created = await begin(async (tx) => {
      if (opts.requireMail && !mailProviders().length) return NO_MAIL;
      const conflict = await createConflict(tx, f);
      if (conflict) return conflict;
      let username = f.typed;
      if (!username) {
        let base = f.email.split("@")[0].replace(/[^a-z0-9._-]/g, "").slice(0, 34);
        if (base.length < 3) base = (base + "member").slice(0, 34);
        const taken = new Set(
          (await tx<{ username: string }[]>`select lower(username) as username from members where lower(username) like ${base + "%"}`).map((r) => r.username),
        );
        username = base;
        for (let n = 2; taken.has(username); n++) username = `${base}${n}`;
      }
      const [m] = await tx<{ id: string; email: string; name: string; username: string }[]>`
        insert into members (username, email, name, clinic, role, created_by, cpp_start_date)
        values (${username}, ${f.email}, ${f.name}, ${f.clinic}, ${f.role}, ${ctx.actor.id}, ${f.cppStart})
        returning id, email, name, username`;
      await memberEvent(ctx, m.id, "created", `role ${f.role}`, tx);
      await audit(ctx, "member", m.id, "created", `role ${f.role}`, tx);
      return m;
    });
  } catch (e) {
    // Someone else took the email or username between the check and the insert.
    if (!isUniqueViolation(e)) throw e;
    return fail((await createConflict(sql(), f)) ?? "That email or username was just taken. Try again.");
  }
  if (typeof created === "string") return fail(created);
  // The invite needs the committed row (its token references it), so it goes out after the commit.
  const { link, sent } = await sendInvite(created);
  await memberEvent(ctx, created.id, "invite_sent", sent ? "emailed" : "link only");
  return sent
    ? ok(`Account created for ${f.name}. Setup email sent to ${f.email}.`, { id: created.id, emailed: true })
    : ok(`Account created for ${f.name}. Email isn't set up, so send them this setup link (expires in 7 days):`, {
        id: created.id,
        emailed: false,
        setupLink: link,
      });
}

/**
 * Sends a new setup invite. The web allows it for anyone who hasn't set up (even disabled members).
 * `strict` (the MCP executor) also requires mail, an invited (not disabled) non-admin member.
 */
export async function resendInvite(
  ctx: AdminCtx,
  id: string,
  opts: { strict?: boolean } = {},
): Promise<Result<{ emailed: boolean; setupLink?: string }>> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  return begin(async (tx) => {
    if (opts.strict && !mailProviders().length) return fail(NO_MAIL);
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (m.status === "active") return fail(`${m.name} has already set up their account. Use "Reset link" if they forgot their password.`);
    if (opts.strict) {
      if (m.role === "admin") return fail(adminMsg(m.name));
      if (m.status !== "invited") return fail(`${m.name} is disabled. Enable them first.`);
    }
    // The row stays locked while the invite goes out, so the status checked above holds.
    const { link, sent } = await sendInvite(m);
    const detail = sent ? "emailed" : "link only";
    await memberEvent(ctx, m.id, "invite_sent", detail, tx);
    await audit(ctx, "member", m.id, "invite_sent", detail, tx);
    return sent
      ? ok(`Setup email re-sent to ${m.email}.`, { emailed: true })
      : ok(`Send ${m.name} this setup link (expires in 7 days):`, { emailed: false, setupLink: link });
  });
}

/** Web only: a one-hour password reset link for an active member. */
export async function createResetLink(ctx: AdminCtx, id: string): Promise<Result<{ link: string }>> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (m.status !== "active") return fail(`${m.name} hasn't set up their account yet. Re-send the invite instead.`);
    const token = await createToken(m.id, "reset");
    await memberEvent(ctx, m.id, "reset_link_created", null, tx);
    await audit(ctx, "member", m.id, "reset_link_created", null, tx);
    return ok(`Send ${m.name} this password reset link (expires in 1 hour):`, { link: absoluteUrl(`/reset-password?token=${token}`) });
  });
}

/**
 * Disable (signs them out everywhere) or re-enable a member. Nobody can disable themselves. The web
 * repeats a disable or enable on a member already in that state. `strict` (the MCP executor) refuses
 * admins and a member already in the target state.
 */
export async function setMemberDisabled(ctx: AdminCtx, id: string, disabled: boolean, opts: { strict?: boolean } = {}): Promise<Result> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (disabled) {
      if (m.id === ctx.actor.id) return fail("You can't disable your own account.");
      if (opts.strict) {
        if (m.role === "admin") return fail(adminMsg(m.name));
        if (m.status === "disabled") return fail(`${m.name} is already disabled.`);
      }
      await tx`update members set status = 'disabled', session_version = session_version + 1, updated_at = now() where id = ${m.id}`;
      await memberEvent(ctx, m.id, "disabled", null, tx);
      await audit(ctx, "member", m.id, "disabled", null, tx);
      return ok(`${m.name} is disabled and signed out everywhere.`);
    }
    if (opts.strict) {
      if (m.role === "admin") return fail(adminMsg(m.name));
      if (m.status !== "disabled") return fail(`${m.name} isn't disabled.`);
    }
    const status = m.has_password ? "active" : "invited";
    await tx`update members set status = ${status}, updated_at = now() where id = ${m.id}`;
    await memberEvent(ctx, m.id, "enabled", null, tx);
    await audit(ctx, "member", m.id, "enabled", status, tx);
    return ok(`${m.name} is re-enabled${status === "invited" ? ". They still need to finish setup; re-send the invite." : "."}`);
  });
}

/** Web only: make someone a Labb admin or remove admin access. Signs them out everywhere. */
export async function setMemberRole(ctx: AdminCtx, id: string, role: "admin" | "member"): Promise<Result> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  if (role !== "admin" && role !== "member") return fail("Choose admin or member.");
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (m.id === ctx.actor.id) return fail("You can't change your own admin access.");
    await tx`update members set role = ${role}, session_version = session_version + 1, updated_at = now() where id = ${m.id}`;
    await memberEvent(ctx, m.id, role === "admin" ? "made_admin" : "admin_removed", null, tx);
    await audit(ctx, "member", m.id, "role", role, tx);
    return ok(role === "admin" ? `${m.name} is now a Labb admin.` : `${m.name} is no longer an admin.`);
  });
}

/**
 * Saves the CPP program record (start date, active/inactive). Logs only what changed, as the web does.
 * `strict` (the MCP executor) requires a CPP member account (role member) and a real change.
 */
export async function setCppProgram(
  ctx: AdminCtx,
  id: string,
  i: { start: string | null; status: "active" | "inactive" },
  opts: { strict?: boolean } = {},
): Promise<Result> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  const start = startDay(i.start);
  if (start && !isDay(start)) return fail(BAD_DATE);
  if (i.status !== "active" && i.status !== "inactive") return fail("Choose active or inactive.");
  const status = i.status;
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (opts.strict) {
      if (m.role !== "member") return fail(`${m.name} isn't a CPP member account.`);
      // The record may have been set to these values since the approval was proposed.
      if ((m.cpp_start_date || null) === start && m.cpp_status === status) return fail("Already set; nothing to change.");
    }
    await tx`
      update members set cpp_start_date = ${start}, cpp_status = ${status},
        cpp_status_changed_at = case when cpp_status <> ${status} then now() else cpp_status_changed_at end,
        updated_at = now()
      where id = ${m.id}`;
    if ((m.cpp_start_date || null) !== start) await memberEvent(ctx, m.id, "cpp_start_date", start ?? "cleared", tx);
    if (m.cpp_status !== status) await memberEvent(ctx, m.id, status === "active" ? "cpp_active" : "cpp_inactive", null, tx);
    await audit(ctx, "member", m.id, "cpp_program", `start ${start ?? "none"}, ${status}`, tx);
    return ok(`Saved the CPP record for ${m.name}.`);
  });
}

// ---- Approval executors (registered by the MCP layer, not here) ----
// No result from these ever carries a setup or reset link: the result is stored on the approval row
// and shown on the approvals page, and the invite must only travel by email.

type Bad = { ok: false; error: string };
const bad = (error: string): Bad => ({ ok: false, error });

function parseMemberId(input: unknown): string | Bad {
  const id = (input as { memberId?: unknown } | null)?.memberId;
  return isUuid(id) ? id : bad("memberId must be a member id.");
}

async function memberForSummary(id: string): Promise<Locked | Bad> {
  const [m] = await sql()<Locked[]>`
    select id, email, name, username, clinic, role, status, password_hash is not null as has_password,
      cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date
    from members where id = ${id}`;
  return m ?? bad(MEMBER_NOT_FOUND);
}

const who = (m: { name: string; email: string; clinic: string | null }) =>
  m.clinic ? `${m.name}, ${m.clinic} (${m.email})` : `${m.name} (${m.email})`;

const optString = (v: unknown): v is string | null | undefined => v === undefined || v === null || typeof v === "string";

/** Claude's create input, checked strictly (no silent cutting): role is always "member". */
function parseCreate(input: unknown): MemberCreate | Bad {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.name !== "string" || typeof i.email !== "string") return bad("name and email are required.");
  if (!optString(i.clinic) || !optString(i.username) || !optString(i.cppStart)) return bad("clinic, username and cppStart must be text.");
  if (i.name.trim().length > 120) return bad("name can be at most 120 characters.");
  if (i.email.trim().length > 160) return bad("email can be at most 160 characters.");
  if ((i.clinic ?? "").trim().length > 160) return bad("clinic can be at most 160 characters.");
  if ((i.username ?? "").trim().length > 40) return bad("username can be at most 40 characters.");
  return { name: i.name, email: i.email, clinic: i.clinic ?? null, username: i.username ?? "", cppStart: startDay(i.cppStart), role: "member" };
}

const createExecutor: Executor = {
  async validate(input) {
    if (!mailProviders().length) return bad(NO_MAIL);
    const i = parseCreate(input);
    if ("ok" in i) return i;
    const f = createFields(i);
    if ("error" in f) return bad(f.error);
    const conflict = await createConflict(sql(), f);
    if (conflict) return bad(conflict);
    const extras = [f.clinic && `clinic ${f.clinic}`, f.typed && `username ${f.typed}`, f.cppStart && `CPP start ${f.cppStart}`].filter(Boolean);
    return {
      ok: true,
      summary: `Create a CPP member account for ${f.name} (${f.email})${extras.length ? `, ${extras.join(", ")}` : ""}, and email them a setup link.`,
    };
  },
  async run(input, ctx) {
    const i = parseCreate(input);
    if ("ok" in i) return i;
    const r = await createMember(ctx, { ...i, role: "member" }, { requireMail: true });
    if (!r.ok) return r;
    const { id, emailed } = r.data!;
    return emailed
      ? ok(r.message, { id, emailed })
      : ok("Account created, but the setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.", { id, emailed });
  },
};

const resendExecutor: Executor = {
  async validate(input) {
    if (!mailProviders().length) return bad(NO_MAIL);
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const m = await memberForSummary(id);
    if ("ok" in m) return m;
    if (m.role === "admin") return bad(adminMsg(m.name));
    if (m.status === "active") return bad(`${m.name} has already set up their account.`);
    if (m.status !== "invited") return bad(`${m.name} is disabled. Enable them first.`);
    return { ok: true, summary: `Email a new setup link to ${who(m)}. Their earlier setup link stops working.` };
  },
  async run(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const r = await resendInvite(ctx, id, { strict: true });
    if (!r.ok) return r;
    return r.data!.emailed
      ? ok(r.message, { emailed: true })
      : ok("The setup email didn't send. Check the mail settings, then re-send the invite from /admin/members.", { emailed: false });
  },
};

const disableExecutor: Executor = {
  async validate(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const m = await memberForSummary(id);
    if ("ok" in m) return m;
    if (m.id === ctx.actor.id) return bad("You can't disable your own account.");
    if (m.role === "admin") return bad(adminMsg(m.name));
    if (m.status === "disabled") return bad(`${m.name} is already disabled.`);
    return { ok: true, summary: `Disable ${who(m)} (now ${m.status}). They will be signed out everywhere.` };
  },
  async run(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    return setMemberDisabled(ctx, id, true, { strict: true });
  },
};

const enableExecutor: Executor = {
  async validate(input) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const m = await memberForSummary(id);
    if ("ok" in m) return m;
    if (m.role === "admin") return bad(adminMsg(m.name));
    if (m.status !== "disabled") return bad(`${m.name} isn't disabled.`);
    const then = m.has_password ? "They can sign in again." : "They haven't finished setup, so they will need a new invite.";
    return { ok: true, summary: `Re-enable ${who(m)}. ${then}` };
  },
  async run(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    return setMemberDisabled(ctx, id, false, { strict: true });
  },
};

function parseProgram(input: unknown): { start: string | null; status: "active" | "inactive" } | Bad {
  const i = (input ?? {}) as Record<string, unknown>;
  if (!optString(i.start)) return bad("start must be a date like 2026-03-31, or null to clear it.");
  const start = startDay(i.start);
  if (start && !isDay(start)) return bad("start must be a date like 2026-03-31, or null to clear it.");
  if (i.status !== "active" && i.status !== "inactive") return bad("status must be active or inactive.");
  return { start, status: i.status };
}

const cppProgramExecutor: Executor = {
  async validate(input) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const p = parseProgram(input);
    if ("ok" in p) return p;
    const m = await memberForSummary(id);
    if ("ok" in m) return m;
    if (m.role !== "member") return bad(`${m.name} isn't a CPP member account.`);
    if ((m.cpp_start_date || null) === p.start && m.cpp_status === p.status) return bad(`Nothing to change: ${m.name}'s CPP record already says that.`);
    return {
      ok: true,
      summary: `Set the CPP record for ${who(m)}: start ${p.start ?? "none"} (now ${m.cpp_start_date ?? "none"}), program ${p.status} (now ${m.cpp_status}).`,
    };
  },
  async run(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const p = parseProgram(input);
    if ("ok" in p) return p;
    return setCppProgram(ctx, id, p, { strict: true });
  },
};

export const memberExecutors: Record<
  "member_create" | "member_resend_invite" | "member_disable" | "member_enable" | "member_set_cpp_program",
  Executor
> = {
  member_create: createExecutor,
  member_resend_invite: resendExecutor,
  member_disable: disableExecutor,
  member_enable: enableExecutor,
  member_set_cpp_program: cppProgramExecutor,
};
