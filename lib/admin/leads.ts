import "server-only";
import { sql } from "@/lib/db";
import { findLeads, type LeadFilters } from "@/lib/leadQuery";
import { emailPartner, leadName, logLeadEvent, type LeadRow } from "@/lib/leads";
import { mailProviders } from "@/lib/mail";
import { quotesFor, type Quote } from "@/lib/quotes";
import { LEAD_STATUSES, isSegment, isStatus, segmentLabel, statusLabel } from "@/lib/segments";
import { audit, fail, leadActor, ok, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
import type { Executor } from "@/lib/pending";

// Lead reads and writes shared by the web admin (app/api/admin/leads) and the MCP tools.
// Every write logs lead_events as the web admin always has, plus one admin_events row.

export const LEAD_NOT_FOUND = "Lead not found.";
const NO_PARTNER = "Choose an active CPP member.";
const NOTE_MAX = 4000;

const isLeadId = (id: unknown): id is string => typeof id === "string" && /^\d{1,18}$/.test(id);
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

// ---- Reads ----

/** A lead as the admin page shows it: no submitter IP (kept in data.ip) and no passed_by admin id. */
export type PublicLead = Omit<LeadRow, "data"> & { data: Record<string, unknown> };

function publicLead(row: LeadRow): PublicLead {
  const { passed_by: _by, ...rest } = row as LeadRow & { passed_by?: unknown };
  void _by;
  const { ip: _ip, ...data } = (row.data || {}) as Record<string, unknown>;
  void _ip;
  return { ...rest, data };
}

export type LeadSearch = LeadFilters & { from?: string; to?: string; type?: string; limit?: number };

const ISO = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/** An ISO date or date-time, or throws. A date-only value is a UTC day; a date-time without an offset is UTC. */
function parseDate(name: string, v: string): { at: Date; dateOnly: boolean } {
  const m = ISO.exec(v.trim());
  // No offset means UTC (never the server's local zone), so results don't depend on where this runs.
  const at = m ? new Date(m[2] ? v.trim() + (m[5] ? "" : "Z") : `${m[1]}T00:00:00Z`) : null;
  if (!m || !at || Number.isNaN(at.getTime()) || (!m[2] && at.toISOString().slice(0, 10) !== m[1])) {
    throw new Error(`${name} must be an ISO date like 2026-03-31 or 2026-03-31T14:00:00Z.`);
  }
  return { at, dateOnly: !m[2] };
}

export function clampLimit(n: unknown, def = 50, max = 200): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : def;
  return Math.min(max, Math.max(1, v));
}

/** Lead search for Claude: the web list's filters plus a created_at range and form type. At most 200 rows. */
export async function searchLeads(s: LeadSearch): Promise<PublicLead[]> {
  const { from, to, type, limit, ...filters } = s;
  const x: { from?: Date; until?: Date; type?: string } = {};
  if (from) x.from = parseDate("from", from).at;
  if (to) {
    const t = parseDate("to", to);
    // Inclusive end: the whole day for a date, the exact instant (to the millisecond) for a date-time.
    x.until = new Date(t.at.getTime() + (t.dateOnly ? 86_400_000 : 1));
  }
  if (type) {
    if (!/^[a-z0-9-]{1,40}$/.test(type)) throw new Error("type must be a lead form type such as contact or quick-test.");
    x.type = type;
  }
  const rows = await findLeads(filters, clampLimit(limit), x);
  return rows.map(publicLead);
}

export type LeadEventView = { event: string; detail: string | null; actor_name: string; created_at: Date };

export async function getLead(id: string): Promise<{ lead: PublicLead; events: LeadEventView[]; quotes: Quote[] } | null> {
  if (!isLeadId(id)) return null;
  const db = sql();
  const [lead] = await db<LeadRow[]>`
    select l.*, m.name as partner_name, m.clinic as partner_clinic from leads l left join members m on m.id = l.partner_id where l.id = ${id}`;
  if (!lead) return null;
  const [events, quotes] = await Promise.all([
    db<LeadEventView[]>`
      select event, detail, coalesce(actor_name, 'System') as actor_name, created_at
      from lead_events where lead_id = ${id} order by created_at desc, id desc`,
    quotesFor({ leadIds: [id] }),
  ]);
  return { lead: publicLead(lead), events: [...events], quotes };
}

// ---- Writes ----

type Bad = { ok: false; error: string };
const bad = (error: string): Bad => ({ ok: false, error });

type Locked = Pick<LeadRow, "id" | "status" | "segment" | "owner" | "archived">;
const lockLead = async (tx: Db, id: string) =>
  (await tx<Locked[]>`select id, status, segment, owner, archived from leads where id = ${id} for update`)[0];

export async function setLeadStatus(ctx: AdminCtx, id: string, status: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  if (!isStatus(status)) return fail(`Choose a status: ${LEAD_STATUSES.map((s) => s.value).join(", ")}.`);
  return begin(async (tx) => {
    const lead = await lockLead(tx, id);
    if (!lead) return fail(LEAD_NOT_FOUND);
    if (lead.status === status) return ok(`Status is already ${statusLabel(status)}.`);
    const detail = `${statusLabel(lead.status)} to ${statusLabel(status)}`;
    await tx`update leads set status = ${status}, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "status", detail, leadActor(ctx), tx);
    await audit(ctx, "lead", id, "status", detail, tx);
    return ok(`Status set to ${statusLabel(status)}.`);
  });
}

export async function addLeadNote(ctx: AdminCtx, id: string, note: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  const text = String(note ?? "").trim();
  if (!text) return fail("Write a note first.");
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
 * Pass a lead to a CPP member and email them, exactly as the web admin does. The partner must be a
 * non-disabled member (the approval executor additionally requires an active CPP status).
 */
export async function passLead(ctx: AdminCtx, id: string, partnerId: string): Promise<Result<{ emailed: boolean }>> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  const actor = leadActor(ctx);
  type Passed = { ok: true; lead: LeadRow; partner: Partner; label: string } | { ok: false; error: string };
  const done = await begin<Passed>(async (tx) => {
    const [lead] = await tx<LeadRow[]>`select * from leads where id = ${id} for update`;
    if (!lead) return bad(LEAD_NOT_FOUND);
    if (!isUuid(partnerId)) return bad(NO_PARTNER);
    const [partner] = await tx<Partner[]>`
      select id, name, email, clinic from members where id = ${partnerId} and role = 'member' and status <> 'disabled'`;
    if (!partner) return bad(NO_PARTNER);
    await tx`update leads set owner = 'partner', partner_id = ${partner.id}, passed_at = now(), passed_by = ${ctx.actor.id}, updated_at = now() where id = ${id}`;
    const label = partnerLabel(partner);
    await logLeadEvent(id, "passed", label, actor, tx);
    await audit(ctx, "lead", id, "passed", label, tx);
    return { ok: true, lead, partner, label };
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

export async function returnLead(ctx: AdminCtx, id: string): Promise<Result> {
  if (!isLeadId(id)) return fail(LEAD_NOT_FOUND);
  return begin(async (tx) => {
    const [lead] = await tx<{ owner: string; partner_name: string | null; partner_clinic: string | null }[]>`
      select l.owner, m.name as partner_name, m.clinic as partner_clinic
      from leads l left join members m on m.id = l.partner_id where l.id = ${id} for update of l`;
    if (!lead) return fail(LEAD_NOT_FOUND);
    if (lead.owner !== "partner") return ok("Lead is already with Labb.");
    await tx`update leads set owner = 'labb', partner_id = null, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "returned", null, leadActor(ctx), tx);
    const from = lead.partner_name ? `From ${partnerLabel({ name: lead.partner_name, clinic: lead.partner_clinic })}` : null;
    await audit(ctx, "lead", id, "returned", from, tx);
    return ok("Lead passed back to Labb.");
  });
}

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

type LeadForSummary = Pick<LeadRow, "id" | "first_name" | "last_name" | "company" | "email" | "owner" | "archived"> & {
  partner_name: string | null;
  partner_clinic: string | null;
};

async function leadForSummary(id: string): Promise<LeadForSummary | Bad> {
  const [lead] = await sql()<LeadForSummary[]>`
    select l.id, l.first_name, l.last_name, l.company, l.email, l.owner, l.archived, m.name as partner_name, m.clinic as partner_clinic
    from leads l left join members m on m.id = l.partner_id where l.id = ${id}`;
  if (!lead) return bad(`Lead #${id} was not found.`);
  if (lead.archived) return bad(`Lead #${id} is archived. Restore it first.`);
  return lead;
}

/** "Jane Doe, Acme", built only from the stored record so the summary is the same every time. */
function leadTitle(l: LeadForSummary): string {
  const person = [l.first_name, l.last_name].filter(Boolean).join(" ");
  const parts = [person, l.company].filter(Boolean);
  return parts.length ? parts.join(", ") : leadName(l);
}

const currentPartner = (l: LeadForSummary) =>
  l.partner_name ? partnerLabel({ name: l.partner_name, clinic: l.partner_clinic }) : "a partner";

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
    return passLead(ctx, id, String((input as { partnerId?: unknown }).partnerId ?? ""));
  },
};

const returnExecutor: Executor = {
  async validate(input) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    const lead = await leadForSummary(id);
    if ("ok" in lead) return lead;
    if (lead.owner !== "partner") return bad(`Lead #${id} is already with Labb.`);
    return { ok: true, summary: `Pass lead #${id} (${leadTitle(lead)}) back to Labb from ${currentPartner(lead)}.` };
  },
  async run(input, ctx) {
    const id = parseLeadId(input);
    if (typeof id !== "string") return id;
    return returnLead(ctx, id);
  },
};

export const leadExecutors: Record<"lead_pass_to_partner" | "lead_return", Executor> = {
  lead_pass_to_partner: passExecutor,
  lead_return: returnExecutor,
};
