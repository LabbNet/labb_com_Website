import "server-only";
import { createToken, EMAIL_RE, USERNAME_RE } from "@/lib/auth";
import { sql } from "@/lib/db";
import { sendInvite } from "@/lib/invites";
import { mailProviders } from "@/lib/mail";
import { quotesFor, type Quote } from "@/lib/quotes";
import { absoluteUrl } from "@/lib/site";
import { clampLimit } from "@/lib/admin/leads";
import { CHANGED } from "@/lib/admin/catalog";
import { audit, fail, memberEvent, ok, STAFF_ROLES, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import type { Executor } from "@/lib/pending";

// Member reads and writes shared by the web admin (app/api/admin/members, .../members/cpp) and the
// MCP tools. Every write logs member_events as the web admin always has, plus one admin_events row.
// createResetLink is web only: no tool may reset a password. Admin access is managed on the
// superadmin's Settings -> Admin users page, which has no service here.
//
// Labb admin and reader accounts are never found by any lookup or action here, as on main's
// /admin/members: nothing in this module can disable, enable, re-invite, reset or change the CPP
// record of an admin or reader.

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

/** CPP program statuses, as main's CPP record form offers them. */
export const CPP_STATUSES = ["active", "inactive", "prospect", "terminated"] as const;
export type CppStatus = (typeof CPP_STATUSES)[number];
/** CPP fee status as main stores it; null is "unknown". */
export const FEE_STATUSES = ["current", "past_due", "not_billed"] as const;
export type FeeStatus = (typeof FEE_STATUSES)[number];
const isCppStatus = (v: unknown): v is CppStatus => typeof v === "string" && (CPP_STATUSES as readonly string[]).includes(v);
const isFee = (v: unknown): v is FeeStatus => typeof v === "string" && (FEE_STATUSES as readonly string[]).includes(v);

/** Roles never reachable through this module (main excludes them from /admin/members). */
const HIDDEN_ROLES = STAFF_ROLES;

export type MemberSummary = {
  id: string; username: string; email: string; name: string; clinic: string | null;
  role: "member" | "learner" | "rep"; status: "invited" | "active" | "disabled";
  created_at: Date; last_login_at: Date | null;
  cpp_status: CppStatus; cpp_start_date: string | null; cpp_fee_status: FeeStatus | null; contracts: number;
};

export type MemberSearch = { q?: string; role?: string; status?: string; cpp?: string; limit?: number };

const ROLES = ["member", "learner", "rep"];
const STATUSES = ["invited", "active", "disabled"];

/**
 * Accounts in the web list's order, never admins or readers. Throws on an unknown role, status or cpp
 * filter.
 */
export async function searchMembers(s: MemberSearch = {}): Promise<MemberSummary[]> {
  const q = (s.q ?? "").trim().toLowerCase().slice(0, 80);
  const role = s.role ?? "";
  const status = s.status ?? "";
  const cpp = s.cpp ?? "";
  if (role && !ROLES.includes(role)) throw new Error("role must be member, learner or rep.");
  if (status && !STATUSES.includes(status)) throw new Error("status must be invited, active or disabled.");
  if (cpp && !isCppStatus(cpp)) throw new Error(`cpp must be one of: ${CPP_STATUSES.join(", ")}.`);
  const like = `%${q}%`;
  return sql()<MemberSummary[]>`
    select id, username, email, name, clinic, role, status, created_at, last_login_at, cpp_status,
      to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_fee_status,
      (select count(*)::int from member_contracts c where c.member_id = members.id) as contracts
    from members
    where role <> all(${HIDDEN_ROLES})
      and (${q} = '' or lower(name) like ${like} or lower(email) like ${like} or lower(username) like ${like} or lower(coalesce(clinic, '')) like ${like})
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

/**
 * A member as the admin page shows it (no password hash, no tokens, no contract bytes), or null. Admin
 * and reader accounts are null, as main's member page 404s them.
 */
export async function getMemberDetail(id: string): Promise<MemberDetail | null> {
  if (!isUuid(id)) return null;
  const db = sql();
  const [member] = await db<MemberDetail["member"][]>`
    select id, username, email, name, clinic, phone, city, state, role, status, created_at, last_login_at, cpp_status,
      to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_status_changed_at, cpp_fee_status,
      (select count(*)::int from member_contracts c where c.member_id = members.id) as contracts
    from members where id = ${id} and role <> all(${HIDDEN_ROLES})`;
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
  has_password: boolean; cpp_status: CppStatus; cpp_start_date: string | null; cpp_fee_status: FeeStatus | null;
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
      cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_fee_status
    from members where id = ${id} and role <> all(${HIDDEN_ROLES}) for no key update`;
  return m ?? null;
}
const dupEmailMsg = (name: string, email: string) =>
  `${name} already has an account with ${email}. Open them in the list below instead of adding them again.`;
const badUsernameMsg = (u: string) =>
  `The username "${u}" isn't valid. Use 3 to 40 lowercase letters, numbers, dots, dashes or underscores, or leave it blank.`;
const takenUsernameMsg = (u: string, name: string) => `The username "${u}" is taken by ${name}. Enter a different username, or leave it blank.`;

/** A new CPP member account. The role is always "member": Labb admins are added on Settings -> Admin users. */
export type MemberCreate = {
  name: string;
  email: string;
  clinic?: string | null;
  /** Blank builds one from the email. The web route drops a browser-autofilled copy of the admin's own. */
  username?: string;
  cppStart?: string | null;
};

type CreateFields = { name: string; email: string; clinic: string | null; role: "member"; typed: string; cppStart: string | null };

/** Normalizes like the web form (trim, cut to the form's lengths, lowercase email) and validates. */
function createFields(i: MemberCreate): CreateFields | { error: string } {
  const name = String(i.name ?? "").trim().slice(0, 120);
  const email = String(i.email ?? "").trim().slice(0, 160).toLowerCase();
  const clinic = String(i.clinic ?? "").trim().slice(0, 160) || null;
  const role = "member" as const;
  const typed = String(i.username ?? "").trim().slice(0, 40).toLowerCase().trim();
  const cppStart = startDay(i.cppStart);
  if (!name || !EMAIL_RE.test(email)) return { error: `Enter a name and a valid email address (received "${email || "blank"}").` };
  return { name, email, clinic, role, typed, cppStart };
}

/** Why the account can't be created as given, or null. Checks run in the web form's order. */
async function createConflict(db: Db, f: CreateFields): Promise<string | null> {
  // A member's alternate sign-in emails (member_emails) count too, as on main.
  const [byEmail] = await db<{ name: string }[]>`
    select name from members where lower(email) = ${f.email} or id in (select member_id from member_emails where lower(email) = ${f.email}) limit 1`;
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
  // Match the new account to a row on the CPP fee list and to signed agreements on file, best effort, as main does.
  await import("@/lib/cppBilling").then((b) => b.relinkFeeSheet()).catch((e) => console.error("[cpp] fee relink", e));
  await import("@/lib/cppAgreements").then((a) => a.relinkAgreements()).catch((e) => console.error("[cpp] agreement relink", e));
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
    if (opts.strict && m.status !== "invited") return fail(`${m.name} is disabled. Enable them first.`);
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
 * Disable (signs them out everywhere) or re-enable a member. Nobody can disable themselves (an admin is
 * never found here anyway). The web repeats a disable or enable on a member already in that state.
 * `strict` (the MCP executor) refuses a member already in the target state.
 */
export async function setMemberDisabled(ctx: AdminCtx, id: string, disabled: boolean, opts: { strict?: boolean } = {}): Promise<Result> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  if (disabled && id.toLowerCase() === ctx.actor.id.toLowerCase()) return fail("You can't disable your own account.");
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    if (disabled) {
      if (opts.strict && m.status === "disabled") return fail(`${m.name} is already disabled.`);
      await tx`update members set status = 'disabled', session_version = session_version + 1, updated_at = now() where id = ${m.id}`;
      await memberEvent(ctx, m.id, "disabled", null, tx);
      await audit(ctx, "member", m.id, "disabled", null, tx);
      return ok(`${m.name} is disabled and signed out everywhere.`);
    }
    if (opts.strict && m.status !== "disabled") return fail(`${m.name} isn't disabled.`);
    const status = m.has_password ? "active" : "invited";
    await tx`update members set status = ${status}, updated_at = now() where id = ${m.id}`;
    await memberEvent(ctx, m.id, "enabled", null, tx);
    await audit(ctx, "member", m.id, "enabled", status, tx);
    return ok(`${m.name} is re-enabled${status === "invited" ? ". They still need to finish setup; re-send the invite." : "."}`);
  });
}

/** The CPP record fields an approval snapshots and re-checks. */
export type CppRecord = { start: string | null; status: CppStatus; fee: FeeStatus | null };

/**
 * Saves the CPP program record (start date, program status, fee status) as main's CPP record form
 * does, logging only what changed: `cpp_fee_status`, then `cpp_start_date`, then `cpp_<status>`.
 * `fee` undefined keeps the current fee status; null sets it to unknown (the web form sends null when
 * its fee select is blank). A status of "terminated" here only changes the record: the web's separate
 * Terminate action (login disabled, notice emailed) stays in the route.
 * `strict` (the MCP executor) requires a CPP member account (role member) and a real change, and
 * refuses "terminated"; `expect` refuses unless the record still has exactly those values.
 */
export async function setCppProgram(
  ctx: AdminCtx,
  id: string,
  i: { start: string | null; status: CppStatus; fee?: FeeStatus | null },
  opts: { strict?: boolean; expect?: CppRecord } = {},
): Promise<Result> {
  if (!isUuid(id)) return fail(MEMBER_NOT_FOUND);
  const start = startDay(i.start);
  if (start && !isDay(start)) return fail(BAD_DATE);
  if (!isCppStatus(i.status)) return fail(`Choose ${CPP_STATUSES.join(", ")}.`);
  if (i.fee !== undefined && i.fee !== null && !isFee(i.fee)) return fail(`Choose a fee status: ${FEE_STATUSES.join(", ")} or unknown.`);
  if (opts.strict && i.status === "terminated") return fail(TERMINATE_WEB_ONLY);
  const status = i.status;
  return begin(async (tx) => {
    const m = await lockMember(tx, id);
    if (!m) return fail(MEMBER_NOT_FOUND);
    const cur: CppRecord = { start: m.cpp_start_date || null, status: m.cpp_status, fee: m.cpp_fee_status ?? null };
    const fee = i.fee === undefined ? cur.fee : i.fee;
    if (opts.strict && m.role !== "member") return fail(`${m.name} isn't a CPP member account.`);
    if (opts.expect && (cur.start !== opts.expect.start || cur.status !== opts.expect.status || cur.fee !== opts.expect.fee)) return fail(CHANGED);
    // The record may have been set to these values since the approval was proposed.
    if (opts.strict && cur.start === start && cur.status === status && cur.fee === fee) return fail("Already set; nothing to change.");
    if (fee !== cur.fee) {
      await tx`update members set cpp_fee_status = ${fee}, cpp_fee_as_of = current_date, cpp_fee_note = null where id = ${m.id}`;
      await memberEvent(ctx, m.id, "cpp_fee_status", fee ?? "unknown", tx);
    }
    await tx`
      update members set cpp_start_date = ${start}, cpp_status = ${status},
        cpp_status_changed_at = case when cpp_status <> ${status} then now() else cpp_status_changed_at end,
        updated_at = now()
      where id = ${m.id}`;
    if (cur.start !== start) await memberEvent(ctx, m.id, "cpp_start_date", start ?? "cleared", tx);
    if (cur.status !== status) await memberEvent(ctx, m.id, `cpp_${status}`, null, tx);
    const feeNote = fee !== cur.fee ? `, fee ${fee ?? "unknown"}` : "";
    await audit(ctx, "member", m.id, "cpp_program", `start ${start ?? "none"}, ${status}${feeNote}`, tx);
    return ok(`Saved the CPP record for ${m.name}.`);
  });
}

/** Why Claude can't terminate: it disables the login and emails a notice, so it stays on the web. */
export const TERMINATE_WEB_ONLY =
  "Terminating a CPP contract disables the member's login and emails them a notice, so it can only be done from the member's page in /admin/members.";

// ---- Approval executors (registered by the MCP layer, not here) ----
// No result from these ever carries a setup or reset link: the result is stored on the approval row
// and shown on the approvals page, and the invite must only travel by email.

type Bad = { ok: false; error: string };
const bad = (error: string): Bad => ({ ok: false, error });

function parseMemberId(input: unknown): string | Bad {
  const id = (input as { memberId?: unknown } | null)?.memberId;
  return isUuid(id) ? id : bad("memberId must be a member id.");
}

/** The member for a summary, never an admin or reader (they are "not found", as on main's members page). */
async function memberForSummary(id: string): Promise<Locked | Bad> {
  const [m] = await sql()<Locked[]>`
    select id, email, name, username, clinic, role, status, password_hash is not null as has_password,
      cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_fee_status
    from members where id = ${id} and role <> all(${HIDDEN_ROLES})`;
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
  return { name: i.name, email: i.email, clinic: i.clinic ?? null, username: i.username ?? "", cppStart: startDay(i.cppStart) };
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
    const r = await createMember(ctx, i, { requireMail: true });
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
    if (id.toLowerCase() === ctx.actor.id.toLowerCase()) return bad("You can't disable your own account.");
    const m = await memberForSummary(id);
    if ("ok" in m) return m;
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

const feeLabel = (f: FeeStatus | null) => (f === null ? "unknown" : f.replace("_", " "));
const recordText = (r: CppRecord) => `start ${r.start ?? "none"}, program ${r.status}, fee ${feeLabel(r.fee)}`;

/**
 * member_set_cpp_program: { memberId, start, status, fee, from }. `from` is the record when Claude
 * asked (start, status, fee); the change runs only if the record still says exactly that.
 * "terminated" is refused (web only: it disables the login and emails a notice).
 */
function parseRecord(v: unknown, what: string): CppRecord | Bad {
  const i = (v ?? {}) as Record<string, unknown>;
  if (!optString(i.start)) return bad(`${what}start must be a date like 2026-03-31, or null to clear it.`);
  const start = startDay(i.start);
  if (start && !isDay(start)) return bad(`${what}start must be a date like 2026-03-31, or null to clear it.`);
  if (!isCppStatus(i.status)) return bad(`${what}status must be one of: ${CPP_STATUSES.join(", ")}.`);
  if (i.fee !== null && !isFee(i.fee)) return bad(`${what}fee must be one of: ${FEE_STATUSES.join(", ")}, or null for unknown.`);
  return { start, status: i.status, fee: i.fee };
}

function parseProgram(input: unknown): { next: CppRecord; from: CppRecord } | Bad {
  const next = parseRecord(input, "");
  if ("ok" in next) return next;
  if (next.status === "terminated") return bad(TERMINATE_WEB_ONLY);
  const from = parseRecord((input as { from?: unknown } | null)?.from, "from.");
  if ("ok" in from) return from;
  return { next, from };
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
    const cur: CppRecord = { start: m.cpp_start_date || null, status: m.cpp_status, fee: m.cpp_fee_status ?? null };
    if (cur.start !== p.from.start || cur.status !== p.from.status || cur.fee !== p.from.fee) return bad(CHANGED);
    if (cur.start === p.next.start && cur.status === p.next.status && cur.fee === p.next.fee) {
      return bad(`Nothing to change: ${m.name}'s CPP record already says that.`);
    }
    return { ok: true, summary: `Set the CPP record for ${who(m)} to ${recordText(p.next)} (now ${recordText(cur)}).` };
  },
  async run(input, ctx) {
    const id = parseMemberId(input);
    if (typeof id !== "string") return id;
    const p = parseProgram(input);
    if ("ok" in p) return p;
    return setCppProgram(ctx, id, p.next, { strict: true, expect: p.from });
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
