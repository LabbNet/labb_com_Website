import "server-only";
import { sql } from "@/lib/db";
import { absoluteUrl } from "@/lib/site";
import { audit, fail, ok, type AdminCtx, type Result } from "@/lib/admin/context";
import type { Member } from "@/lib/auth";

// Pending actions: approval-gated tools (Claude) store what they want to do here, and the same admin
// approves it from /admin/approvals/<id> in a normal web session. Rows live 30 minutes.
//
// "expired" is computed on read (a pending row whose expires_at has passed, by the database clock);
// rows are never rewritten to 'expired'. The claim uses the same database clock, so the two agree.

export type Executor = {
  validate(input: unknown, ctx: AdminCtx): Promise<{ ok: true; summary: string } | { ok: false; error: string }>;
  run(input: unknown, ctx: AdminCtx): Promise<Result<unknown>>;
};

export type PendingStatus = "pending" | "approved" | "cancelled" | "failed" | "expired";

export type PendingRow = {
  id: string;
  actor_id: string;
  actor_name: string;
  tool: string;
  input: unknown;
  summary: string;
  status: PendingStatus;
  result: string | null;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
};

// Module-level registry. Registering a tool twice is a bug (two modules claiming one tool), so it throws.
const executors = new Map<string, Executor>();

export function registerExecutor(tool: string, e: Executor): void {
  if (executors.has(tool)) throw new Error(`Executor already registered for ${tool}`);
  executors.set(tool, e);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_CLAIMABLE = "This request was already decided, has expired, or belongs to another admin.";
const RUN_ERROR = "Something went wrong while running this. Nothing else will be tried; ask Claude to check and propose it again.";

export async function proposeAction(
  ctx: AdminCtx,
  tool: string,
  input: unknown,
): Promise<Result<{ id: string; url: string; summary: string; expiresAt: string }>> {
  const e = executors.get(tool);
  if (!e) return fail(`Unknown action: ${tool}`);
  if (input === undefined) return fail("Input is required.");
  const v = await e.validate(input, ctx);
  if (!v.ok) return fail(v.error);
  const [row] = await sql()<{ id: string; expires_at: Date }[]>`
    insert into admin_pending_actions (actor_id, tool, input, summary, expires_at)
    values (${ctx.actor.id}, ${tool}, ${sql().json(input as never)}, ${v.summary}, now() + interval '30 minutes')
    returning id, expires_at`;
  await audit(ctx, "pending_action", row.id, "proposed", tool);
  return ok("Waiting for approval.", {
    id: row.id,
    url: absoluteUrl(`/admin/approvals/${row.id}`),
    summary: v.summary,
    expiresAt: new Date(row.expires_at).toISOString(),
  });
}

export async function getPending(id: string): Promise<PendingRow | null> {
  if (!UUID.test(id)) return null;
  const rows = await sql()<PendingRow[]>`
    select p.id, p.actor_id, m.name as actor_name, p.tool, p.input, p.summary,
      case when p.status = 'pending' and p.expires_at <= now() then 'expired' else p.status end as status,
      p.result, p.created_at, p.expires_at, p.decided_at
    from admin_pending_actions p join members m on m.id = p.actor_id
    where p.id = ${id}`;
  return rows[0] ?? null;
}

/** The admin's open requests (pending and not yet expired), newest first. */
export async function listPending(actorId: string): Promise<PendingRow[]> {
  if (!UUID.test(actorId)) return [];
  return sql()<PendingRow[]>`
    select p.id, p.actor_id, m.name as actor_name, p.tool, p.input, p.summary, p.status,
      p.result, p.created_at, p.expires_at, p.decided_at
    from admin_pending_actions p join members m on m.id = p.actor_id
    where p.actor_id = ${actorId} and p.status = 'pending' and p.expires_at > now()
    order by p.created_at desc, p.id
    limit 100`;
}

async function finish(id: string, status: "approved" | "failed", result: string) {
  await sql()`update admin_pending_actions set status = ${status}, result = ${result}, decided_at = now() where id = ${id}`;
}

/**
 * Approve or cancel. Only the admin who proposed it, only while pending and unexpired. The claim is a
 * single conditional UPDATE, so two concurrent approvals can't both run the executor. Approval
 * re-validates the stored input (never anything from the form) and runs it as a Claude-channel action
 * by the signed-in admin.
 */
export async function decidePending(
  id: string,
  admin: Member,
  decision: "approve" | "cancel",
  ip: string | null = null,
): Promise<Result<{ status: string; result: string | null }>> {
  if (!UUID.test(id)) return fail(NOT_CLAIMABLE);
  const ctx: AdminCtx = { actor: { id: admin.id, name: admin.name, email: admin.email }, channel: "claude", ip };

  if (decision === "cancel") {
    const rows = await sql()<{ tool: string }[]>`
      update admin_pending_actions set status = 'cancelled', decided_at = now()
      where id = ${id} and status = 'pending' and expires_at > now() and actor_id = ${admin.id}
      returning tool`;
    if (!rows.length) return fail(NOT_CLAIMABLE);
    await audit(ctx, "pending_action", id, "cancelled", rows[0].tool);
    return ok("Cancelled.", { status: "cancelled", result: null });
  }
  if (decision !== "approve") return fail("Choose Approve or Cancel.");

  // Refuse before claiming when this server can't run the tool, so the row stays pending (it expires).
  const row = await getPending(id);
  const e = row && executors.get(row.tool);
  if (row && !e) return fail("This kind of request can't be approved right now.");

  const claimed = await sql()<{ tool: string; input: unknown }[]>`
    update admin_pending_actions set status = 'approved', decided_at = now()
    where id = ${id} and status = 'pending' and expires_at > now() and actor_id = ${admin.id}
    returning tool, input`;
  if (!claimed.length || !e) return fail(NOT_CLAIMABLE);
  const { tool, input } = claimed[0];

  const failed = async (error: string) => {
    await finish(id, "failed", error);
    await audit(ctx, "pending_action", id, "failed", tool);
    return fail(error);
  };

  // Only the executor calls are inside the try, so a failure while recording an outcome is never
  // re-recorded as a second "failed".
  let v: Awaited<ReturnType<Executor["validate"]>>;
  let r: Result<unknown> | null = null;
  try {
    v = await e.validate(input, ctx);
    if (v.ok) r = await e.run(input, ctx);
  } catch (err) {
    // Log which request failed and the error type, never the input values (the message can echo them).
    const name = err instanceof Error ? err.name : typeof err;
    const code = (err as { code?: unknown })?.code;
    const at = err instanceof Error ? (err.stack?.split("\n").find((l) => l.trim().startsWith("at ")) ?? "").trim() : "";
    console.error(`[pending] ${tool} ${id} threw: ${name}${typeof code === "string" ? ` (${code})` : ""} ${at}`.trim());
    return await failed(RUN_ERROR);
  }
  if (!v.ok) return await failed(v.error);
  if (!r) return await failed(RUN_ERROR);
  if (!r.ok) return await failed(r.error);
  await finish(id, "approved", r.message);
  await audit(ctx, "pending_action", id, "approved", tool);
  return ok(r.message, { status: "approved", result: r.message });
}
