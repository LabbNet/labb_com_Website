import "server-only";
import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";

// Who is making an admin change and through which channel. Service functions in lib/admin/*
// take this instead of reading request headers, so the web routes and the MCP tools share them.
export type AdminCtx = {
  actor: { id: string; name: string; email: string };
  channel: "web" | "claude";
  ip: string | null;
};

/**
 * Labb staff roles. Claude never acts on these accounts, and member-identifying output (members,
 * learners, quotes, trade shows, signed-in analytics) leaves them out.
 */
export const STAFF_ROLES = ["admin", "reader"];

export type Result<T = undefined> = { ok: true; message: string; data?: T } | { ok: false; error: string };

export const ok = <T>(message: string, data?: T): Result<T> =>
  data === undefined ? { ok: true, message } : { ok: true, message, data };

export const fail = (error: string): Result<never> => ({ ok: false, error });

const VIA_CLAUDE = "(via Claude)";

/** Actor for lead_events: the admin's name, marked when the change came from Claude. */
export function leadActor(ctx: AdminCtx): { id: string; name: string } {
  const name = ctx.channel === "claude" ? `${ctx.actor.name} ${VIA_CLAUDE}` : ctx.actor.name;
  return { id: ctx.actor.id, name };
}

/** Event detail, with " (via Claude)" appended when the change came from Claude. */
export function viaDetail(ctx: AdminCtx, detail?: string | null): string | null {
  if (ctx.channel !== "claude") return detail ?? null;
  return detail ? `${detail} ${VIA_CLAUDE}` : VIA_CLAUDE;
}

/** A connection or an open transaction (postgres.js `sql()` or the `tx` from `sql().begin`). */
export type Db = ReturnType<typeof sql>;

/**
 * One admin_events row per admin write, from either channel. Pass `db` (a transaction) to make the
 * audit row commit or roll back together with the change it records.
 */
export async function audit(
  ctx: AdminCtx,
  entity: string,
  entityId: string | null,
  action: string,
  detail?: string | null,
  db: Db = sql(),
): Promise<void> {
  await db`
    insert into admin_events (actor_id, actor_name, channel, entity, entity_id, action, detail)
    values (${ctx.actor.id}, ${ctx.actor.name}, ${ctx.channel}, ${entity}, ${entityId}, ${action}, ${detail ?? null})`;
}

/**
 * member_events row for a change an admin made to a member. Writes the table directly (not
 * lib/auth logEvent, which reads request headers) so it also works for Claude calls. Pass `db` (a
 * transaction) to commit it together with the change.
 */
export async function memberEvent(
  ctx: AdminCtx,
  memberId: string,
  event: string,
  detail?: string | null,
  db: Db = sql(),
): Promise<void> {
  await db`
    insert into member_events (member_id, actor_id, event, detail, ip)
    values (${memberId}, ${ctx.actor.id}, ${event}, ${viaDetail(ctx, detail)}, ${ctx.ip})`;
}

/** Context for a web admin request. The only helper here that needs a Next request scope. */
export async function webCtx(admin: Member): Promise<AdminCtx> {
  const [{ headers }, { clientIp }] = await Promise.all([import("next/headers"), import("@/lib/http")]);
  const found = clientIp(await headers());
  return {
    actor: { id: admin.id, name: admin.name, email: admin.email },
    channel: "web",
    ip: found === "unknown" ? null : found,
  };
}
