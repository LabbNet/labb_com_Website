import "server-only";
import { sql } from "@/lib/db";
import { findLeads, type LeadFilters, type LeadRange } from "@/lib/leadQuery";
import { upsertPerson } from "@/lib/crm";
import { contactsFor, type LeadContact } from "@/lib/leadContacts";
import { emailPartner, leadName, logLeadEvent, tagOtherLeads, type LeadRow } from "@/lib/leads";
import { mailProviders } from "@/lib/mail";
import { quotesFor, type Quote } from "@/lib/quotes";
import { LEAD_STATUSES, isSegment, isStatus, segmentLabel, statusLabel } from "@/lib/segments";
import { audit, fail, leadActor, ok, STAFF_ROLES, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import type { Executor } from "@/lib/pending";

// Lead reads and writes shared by the web admin (app/api/admin/leads) and the MCP tools.
// Every write logs lead_events as the web admin always has, plus one admin_events row.

export const LEAD_NOT_FOUND = "Lead not found.";
const NO_PARTNER = "Choose an active CPP member.";
/** Shown to Claude in place of a lead partner's name once that account is no longer a member (made an admin or reader). */
const NOT_A_MEMBER = "(not a CPP member)";
const NOTE_MAX = 4000;

const isLeadId = (id: unknown): id is string => typeof id === "string" && /^\d{1,18}$/.test(id);
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

// ---- Reads ----

/**
 * A lead as Claude gets it: an explicit allow-list of columns. Left out on purpose: book_token (the
 * /meet/{token} booking secret), passed_by, accepted_by and meeting_host (internal member ids), the
 * submitter IP (data.ip), and any form field or UTM key, at any depth, whose name looks like a token,
 * secret or password.
 */
export type PublicLead = Pick<
  LeadRow,
  | "id" | "type" | "segment" | "products" | "first_name" | "last_name" | "email" | "phone" | "company" | "city" | "state"
  | "industry" | "volume" | "interest" | "message" | "resource" | "page" | "referrer" | "utm" | "owner" | "partner_id"
  | "passed_at" | "status" | "archived" | "notified" | "created_at" | "updated_at"
> & {
  data: Record<string, unknown>;
  partner_name: string | null;
  partner_clinic: string | null;
  accepted_at: Date | null;
  existing_client: boolean;
};

const SECRET_KEY = /token|secret|password|session_version/i;

/**
 * A copy of public form JSON (data, utm) without any key, at any depth (inside nested objects and
 * arrays too), whose name looks like a token, secret, password or session version.
 */
function withoutSecretKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutSecretKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!SECRET_KEY.test(k)) out[k] = withoutSecretKeys(x);
    return out;
  }
  return v;
}

function publicLead(row: LeadRow): PublicLead {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((row.data || {}) as Record<string, unknown>)) {
    if (k !== "ip" && !SECRET_KEY.test(k)) data[k] = withoutSecretKeys(v);
  }
  return {
    id: row.id,
    type: row.type,
    segment: row.segment,
    products: row.products,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    city: row.city,
    state: row.state,
    industry: row.industry,
    volume: row.volume,
    interest: row.interest,
    message: row.message,
    resource: row.resource,
    page: row.page,
    referrer: row.referrer,
    utm: withoutSecretKeys(row.utm) as LeadRow["utm"],
    data,
    owner: row.owner,
    partner_id: row.partner_id,
    partner_name: row.partner_name ?? null,
    partner_clinic: row.partner_clinic ?? null,
    passed_at: row.passed_at,
    accepted_at: row.accepted_at ?? null,
    status: row.status,
    archived: row.archived,
    existing_client: row.existing_client ?? false,
    notified: row.notified,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export type LeadSearch = LeadFilters & { from?: string; to?: string; limit?: number };

/** Form types as lib/leadQuery findLeads accepts them; anything else would be silently ignored there. */
const LEAD_TYPE = /^[a-z-]{2,40}$/;

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|([+-])(\d{2}):?(\d{2}))?)?$/;

/**
 * An ISO date or date-time, or throws. A date-only value is a UTC day; a date-time without an offset is
 * UTC. Strict: every typed field must survive the round trip (no Feb 30 rolling into March, no hour 24).
 */
function parseDate(name: string, v: string): { at: Date; dateOnly: boolean } {
  const m = ISO.exec(v.trim());
  const at = m ? strictInstant(m) : null;
  if (!m || !at) throw new Error(`${name} must be an ISO date like 2026-03-31 or 2026-03-31T14:00:00Z.`);
  return { at, dateOnly: m[4] === undefined };
}

function strictInstant(m: RegExpExecArray): Date | null {
  const [y, mo, d, h = 0, mi = 0, sec = 0] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? undefined : Number(x)));
  const ms = m[7] ? Number(m[7].padEnd(3, "0").slice(0, 3)) : 0;
  // No offset means UTC (never the server's local zone), so results don't depend on where this runs.
  const oh = m[10] ? Number(m[10]) : 0;
  const om = m[11] ? Number(m[11]) : 0;
  if (oh > 23 || om > 59) return null;
  const offset = (m[9] === "-" ? -1 : 1) * (oh * 60 + om);
  // setUTCFullYear, not Date.UTC, which maps years 0-99 to 1900-1999.
  const local = new Date(0);
  local.setUTCFullYear(y!, mo! - 1, d!);
  local.setUTCHours(h!, mi!, sec!, ms);
  const utc = local.getTime();
  // Read the instant back in the caller's offset; each field must be exactly what was typed.
  const same =
    local.getUTCFullYear() === y &&
    local.getUTCMonth() === mo! - 1 &&
    local.getUTCDate() === d &&
    local.getUTCHours() === h &&
    local.getUTCMinutes() === mi &&
    local.getUTCSeconds() === sec;
  return same ? new Date(utc - offset * 60_000) : null;
}

export function clampLimit(n: unknown, def = 50, max = 200): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : def;
  return Math.min(max, Math.max(1, v));
}

/**
 * Lead search for Claude: the web list's filters (findLeads, so not-qualified leads and existing clients
 * are left out unless asked for, and the text search also matches additional contacts) plus a
 * created_at range. At most 200 rows.
 */
export async function searchLeads(s: LeadSearch): Promise<PublicLead[]> {
  const { from, to, limit, ...filters } = s;
  // Partner name and clinic only while the partner is a member (an account later made staff shows null).
  const x: LeadRange = { memberPartners: true };
  if (from) x.from = parseDate("from", from).at;
  if (to) {
    const t = parseDate("to", to);
    // Inclusive end: the whole day for a date, the exact instant (to the millisecond) for a date-time.
    x.until = new Date(t.at.getTime() + (t.dateOnly ? 86_400_000 : 1));
  }
  if (filters.type && !LEAD_TYPE.test(filters.type)) throw new Error("type must be a lead form type such as contact or quick-test.");
  if (filters.client && !["no", "yes", "all"].includes(filters.client)) throw new Error("client must be no, yes or all.");
  const rows = await findLeads(filters, clampLimit(limit), x);
  return rows.map(publicLead);
}

export type LeadEventView = { event: string; detail: string | null; actor_name: string; created_at: Date };

/** An additional contact on a lead (lead_contacts), as the lead page lists them. Public text, like the lead's own. */
export type LeadContactView = Pick<LeadContact, "id" | "first_name" | "last_name" | "title" | "email" | "phone" | "created_at">;

export async function getLead(id: string): Promise<{ lead: PublicLead; contacts: LeadContactView[]; events: LeadEventView[]; quotes: Quote[] } | null> {
  if (!isLeadId(id)) return null;
  const db = sql();
  const [lead] = await db<LeadRow[]>`
    select l.*, case when m.role = 'member' then m.name end as partner_name, case when m.role = 'member' then m.clinic end as partner_clinic
    from leads l left join members m on m.id = l.partner_id where l.id = ${id}`;
  if (!lead) return null;
  const [contacts, events, quotes, staff] = await Promise.all([
    contactsFor([id]),
    db<LeadEventView[]>`
      select event, detail, coalesce(actor_name, 'System') as actor_name, created_at
      from lead_events where lead_id = ${id} order by created_at desc, id desc`,
    quotesFor({ leadIds: [id] }),
    // Quotes owned by a Labb admin or reader account are left out.
    db<{ id: string }[]>`select m.id from members m join member_quotes q on q.member_id = m.id where q.lead_id = ${id} and m.role = any(${STAFF_ROLES})`,
  ]);
  const staffIds = new Set(staff.map((r) => r.id));
  return {
    lead: publicLead(lead),
    contacts: contacts.map(({ id, first_name, last_name, title, email, phone, created_at }) => ({ id, first_name, last_name, title, email, phone, created_at })),
    events: [...events],
    quotes: quotes.filter((q) => !staffIds.has(q.member_id)),
  };
}

// ---- Writes ----

type Bad = { ok: false; error: string };
const bad = (error: string): Bad => ({ ok: false, error });

type Locked = Pick<LeadRow, "id" | "email" | "status" | "segment" | "owner" | "archived">;
const lockLead = async (tx: Db, id: string) =>
  (await tx<Locked[]>`select id, email, status, segment, owner, archived from leads where id = ${id} for update`)[0];

/**
 * Set a lead's status, as the web lead page does. existing_client follows the status. Moving to
 * "existing-client" also tags every other lead with the same email (each logged on its own history)
 * and marks the CRM person a customer.
 */
export async function setLeadStatus(ctx: AdminCtx, id: string, status: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  if (!isStatus(status)) return fail(`Choose a status: ${LEAD_STATUSES.map((s) => s.value).join(", ")}.`);
  const client = status === "existing-client";
  const r = await begin<Result<{ email: string }>>(async (tx) => {
    const lead = await lockLead(tx, id);
    if (!lead) return fail(LEAD_NOT_FOUND);
    if (lead.status === status) return ok(`Status is already ${statusLabel(status)}.`);
    const detail = `${statusLabel(lead.status)} to ${statusLabel(status)}`;
    await tx`update leads set status = ${status}, existing_client = ${client}, updated_at = now() where id = ${id}`;
    const tagged = client ? await tagOtherLeads({ id, email: lead.email }, leadActor(ctx), tx) : [];
    await logLeadEvent(id, "status", detail, leadActor(ctx), tx);
    const also = tagged.length ? `; also tagged lead${tagged.length === 1 ? "" : "s"} ${tagged.map((t) => `#${t}`).join(", ")} (same email)` : "";
    await audit(ctx, "lead", id, "status", detail + also, tx);
    return ok(`Status set to ${statusLabel(status)}.`, { email: lead.email });
  });
  if (!r.ok) return r;
  // After the commit, as the web route always has (upsertPerson uses its own connection).
  if (client && r.data) await upsertPerson(r.data.email.toLowerCase(), { stage: "customer" });
  return ok(r.message);
}

export async function addLeadNote(ctx: AdminCtx, id: string, note: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  // The web route already trimmed then cut the note to 4000 (field()); keep that exact text, so a
  // cut that ends on a space stores the space as it always has.
  const raw = String(note ?? "");
  const text = ctx.channel === "web" ? raw : raw.trim();
  if (!text.trim()) return fail("Write a note first.");
  if (text.length > NOTE_MAX) return fail(`A note can be at most ${NOTE_MAX} characters.`);
  return begin(async (tx) => {
    if (!(await lockLead(tx, id))) return fail(LEAD_NOT_FOUND);
    await logLeadEvent(id, "note", text, leadActor(ctx), tx);
    await tx`update leads set updated_at = now() where id = ${id}`;
    await audit(ctx, "lead", id, "note", text, tx);
    return ok("Note saved.");
  });
}

export async function setLeadSegment(ctx: AdminCtx, id: string, segment: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  if (!isSegment(segment)) return fail("Choose a valid segment.");
  return begin(async (tx) => {
    const lead = await lockLead(tx, id);
    if (!lead) return fail(LEAD_NOT_FOUND);
    if (lead.segment === segment) return ok(`Segment is already ${segmentLabel(segment)}.`);
    const detail = `${segmentLabel(lead.segment)} to ${segmentLabel(segment)}`;
    await tx`update leads set segment = ${segment}, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "segment", detail, leadActor(ctx), tx);
    await audit(ctx, "lead", id, "segment", detail, tx);
    return ok(`Segment changed to ${segmentLabel(segment)}.`);
  });
}

type Partner = { id: string; name: string; email: string; clinic: string | null };
const partnerLabel = (p: { name: string; clinic: string | null }) => (p.clinic ? `${p.clinic} (${p.name})` : p.name);

/**
 * strict: the approval executors' mode. Every precondition their validate checked is checked again
 * inside the write's transaction, with the lead row locked (and the partner row share-locked), so a
 * change between validate and run can't slip through. The web path doesn't pass it and keeps its
 * long-standing checks.
 */
export type LeadWriteOptions = { strict?: boolean };

const archivedMsg = (id: string) => `Lead #${id} is archived. Restore it first.`;
const withLabbMsg = (id: string) => `Lead #${id} is already with Labb.`;

/**
 * Pass a lead to a CPP member and email them, exactly as the web admin does. The partner must be a
 * non-disabled member. With strict (approvals): the lead must also be unarchived and with Labb, and
 * the partner must have an active CPP status.
 */
export async function passLead(
  ctx: AdminCtx,
  id: string,
  partnerId: string,
  opts: LeadWriteOptions = {},
): Promise<Result<{ emailed: boolean }>> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  const actor = leadActor(ctx);
  type Passed = { ok: true; lead: LeadRow; partner: Partner; label: string } | { ok: false; error: string };
  const done = await begin<Passed>(async (tx) => {
    // cur_*: the current partner, for the strict (Claude) message only; named only while a member.
    const [lead] = await tx<(LeadRow & { cur_name: string | null; cur_clinic: string | null; cur_staff: boolean })[]>`
      select l.*, case when m.role = 'member' then m.name end as cur_name, case when m.role = 'member' then m.clinic end as cur_clinic,
        coalesce(m.role <> 'member', false) as cur_staff
      from leads l left join members m on m.id = l.partner_id where l.id = ${id} for update of l`;
    if (!lead) return bad(LEAD_NOT_FOUND);
    if (opts.strict) {
      if (lead.archived) return bad(archivedMsg(id));
      if (lead.owner !== "labb") {
        const cur = lead.cur_staff ? NOT_A_MEMBER : lead.cur_name ? partnerLabel({ name: lead.cur_name, clinic: lead.cur_clinic }) : "a partner";
        return bad(`Lead #${id} is already passed to ${cur}. Return it to Labb first.`);
      }
    }
    if (!isUuid(partnerId)) return bad(NO_PARTNER);
    const [partner] = opts.strict
      ? await tx<Partner[]>`
          select id, name, email, clinic from members
          where id = ${partnerId} and role = 'member' and status <> 'disabled' and cpp_status = 'active' for share`
      : await tx<Partner[]>`
          select id, name, email, clinic from members where id = ${partnerId} and role = 'member' and status <> 'disabled'`;
    if (!partner) return bad(NO_PARTNER);
    await tx`update leads set owner = 'partner', partner_id = ${partner.id}, passed_at = now(), passed_by = ${ctx.actor.id},
      accepted_at = null, accepted_by = null, meeting_host = null, updated_at = now() where id = ${id}`;
    const label = partnerLabel(partner);
    await logLeadEvent(id, "passed", label, actor, tx);
    await audit(ctx, "lead", id, "passed", label, tx);
    const { cur_name: _n, cur_clinic: _c, cur_staff: _s, ...row } = lead;
    void _n;
    void _c;
    void _s;
    return { ok: true, lead: row, partner, label };
  });
  if (!done.ok) return done;
  const { lead, partner, label } = done;
  // The email goes out after the pass is committed, as it always has.
  const sent = await emailPartner(partner, lead);
  await logLeadEvent(id, "partner_emailed", sent ? `Emailed ${partner.email}` : `Email not sent to ${partner.email} (email not configured)`, actor);
  return ok(
    sent ? `Lead passed to ${label} and they were emailed.` : `Lead passed to ${label}. Email isn't set up, so let them know it's in their CPP login.`,
    { emailed: sent },
  );
}

/**
 * Pass a lead back to Labb. With strict (approvals): the lead must be unarchived, with a partner, and
 * with exactly opts.partnerId; a Labb-owned lead is a failure rather than an ok no-op.
 */
export async function returnLead(
  ctx: AdminCtx,
  id: string,
  opts: LeadWriteOptions & { partnerId?: string } = {},
): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  return begin(async (tx) => {
    const [lead] = await tx<{ owner: string; archived: boolean; partner_id: string | null; partner_name: string | null; partner_clinic: string | null; partner_staff: boolean }[]>`
      select l.owner, l.archived, l.partner_id, m.name as partner_name, m.clinic as partner_clinic, coalesce(m.role <> 'member', false) as partner_staff
      from leads l left join members m on m.id = l.partner_id where l.id = ${id} for update of l`;
    if (!lead) return fail(LEAD_NOT_FOUND);
    // label goes into the admin audit row as it always has; Claude's message names the partner only while a member.
    const label = lead.partner_name ? partnerLabel({ name: lead.partner_name, clinic: lead.partner_clinic }) : null;
    if (opts.strict) {
      if (lead.archived) return fail(archivedMsg(id));
      if (lead.owner !== "partner") return fail(withLabbMsg(id));
      if (!opts.partnerId || lead.partner_id !== opts.partnerId) return fail(notThatPartner(id, lead.partner_staff ? NOT_A_MEMBER : label));
    }
    if (lead.owner !== "partner") return ok("Lead is already with Labb.");
    await tx`update leads set owner = 'labb', partner_id = null, accepted_at = null, accepted_by = null, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "returned", null, leadActor(ctx), tx);
    await audit(ctx, "lead", id, "returned", label ? `From ${label}` : null, tx);
    return ok("Lead passed back to Labb.");
  });
}

const notThatPartner = (id: string, label: string | null) => `Lead #${id} is with ${label ?? "a partner"}, not the partner given.`;

export async function setLeadArchived(ctx: AdminCtx, id: string, archived: boolean): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  const event = archived ? "archived" : "unarchived";
  return begin(async (tx) => {
    if (!(await lockLead(tx, id))) return fail(LEAD_NOT_FOUND);
    await tx`update leads set archived = ${archived}, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, event, null, leadActor(ctx), tx);
    await audit(ctx, "lead", id, event, null, tx);
    return ok(archived ? "Lead archived. It stays in the database and can be restored." : "Lead restored.");
  });
}

// ---- Approval executors (registered by the MCP layer, not here) ----

function parseLeadId(input: unknown): string | Bad {
  const raw = (input as { leadId?: unknown } | null)?.leadId;
  const id = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? String(raw) : raw;
  return isLeadId(id) ? id : bad("leadId must be a lead number.");
}

type LeadForSummary = Pick<LeadRow, "id" | "first_name" | "last_name" | "company" | "email" | "owner" | "archived" | "partner_id"> & {
  /** Name and clinic only while the partner account is a member; partner_staff when it is not. */
  partner_name: string | null;
  partner_clinic: string | null;
  partner_staff: boolean;
};

async function leadForSummary(id: string): Promise<LeadForSummary | Bad> {
  const [lead] = await sql()<LeadForSummary[]>`
    select l.id, l.first_name, l.last_name, l.company, l.email, l.owner, l.archived, l.partner_id,
      case when m.role = 'member' then m.name end as partner_name, case when m.role = 'member' then m.clinic end as partner_clinic,
      coalesce(m.role <> 'member', false) as partner_staff
    from leads l left join members m on m.id = l.partner_id where l.id = ${id}`;
  if (!lead) return bad(`Lead #${id} was not found.`);
  if (lead.archived) return bad(archivedMsg(id));
  return lead;
}

/** "Jane Doe, Acme", built only from the stored record so the summary is the same every time. */
function leadTitle(l: LeadForSummary): string {
  const person = [l.first_name, l.last_name].filter(Boolean).join(" ");
  const parts = [person, l.company].filter(Boolean);
  return parts.length ? parts.join(", ") : leadName(l);
}

const currentPartner = (l: LeadForSummary) =>
  l.partner_staff ? NOT_A_MEMBER : l.partner_name ? partnerLabel({ name: l.partner_name, clinic: l.partner_clinic }) : "a partner";

const passExecutor: Executor = {
  async validate(input) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    const partnerId = (input as { partnerId?: unknown }).partnerId;
    if (!isUuid(partnerId)) return bad(NO_PARTNER);
    const lead = await leadForSummary(id);
    if ("ok" in lead) return lead;
    if (lead.owner === "partner") return bad(`Lead #${id} is already passed to ${currentPartner(lead)}. Return it to Labb first.`);
    const [p] = await sql()<Partner[]>`
      select id, name, email, clinic from members
      where id = ${partnerId} and role = 'member' and status <> 'disabled' and cpp_status = 'active'`;
    if (!p) return bad(NO_PARTNER);
    const who = p.clinic ? `${p.clinic} (${p.name}, ${p.email})` : `${p.name} (${p.email})`;
    const mail = mailProviders().length ? "They will be emailed." : "Email isn't set up, so they won't be emailed.";
    return { ok: true, summary: `Pass lead #${id} (${leadTitle(lead)}) to ${who}. ${mail}` };
  },
  async run(input, ctx) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    // strict: re-check everything validate checked, inside the write's own transaction.
    return passLead(ctx, id, String((input as { partnerId?: unknown }).partnerId ?? ""), { strict: true });
  },
};

const returnExecutor: Executor = {
  async validate(input) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    // The partner the lead is with now; run refuses if it has moved since.
    const partnerId = (input as { partnerId?: unknown }).partnerId;
    if (!isUuid(partnerId)) return bad("partnerId must be the id of the partner the lead is with.");
    const lead = await leadForSummary(id);
    if ("ok" in lead) return lead;
    if (lead.owner !== "partner") return bad(withLabbMsg(id));
    if (lead.partner_id !== partnerId) return bad(notThatPartner(id, lead.partner_name || lead.partner_staff ? currentPartner(lead) : null));
    return { ok: true, summary: `Pass lead #${id} (${leadTitle(lead)}) back to Labb from ${currentPartner(lead)}.` };
  },
  async run(input, ctx) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    const partnerId = (input as { partnerId?: unknown }).partnerId;
    return returnLead(ctx, id, { strict: true, partnerId: typeof partnerId === "string" ? partnerId : undefined });
  },
};

export const leadExecutors: Record<"lead_pass_to_partner" | "lead_return", Executor> = {
  lead_pass_to_partner: passExecutor,
  lead_return: returnExecutor,
};
