import "server-only";
import { sql } from "@/lib/db";
import { absoluteUrl } from "@/lib/site";
import { audit, fail, ok, type AdminCtx, type Db, type Result } from "@/lib/admin/context";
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

/** True when an executor is registered for this tool in this module instance. */
export function hasExecutor(tool: string): boolean {
  return executors.has(tool);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_CLAIMABLE = "This request was already decided, has expired, or belongs to another admin.";
const changed = (now: string) => `The details changed since Claude asked (now: ${now}). Ask Claude to request it again.`;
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
  // The row and its "proposed" audit commit together.
  const row = await begin(async (tx) => {
    const [r] = await tx<{ id: string; expires_at: Date }[]>`
      insert into admin_pending_actions (actor_id, tool, input, summary, expires_at)
      values (${ctx.actor.id}, ${tool}, ${tx.json(input as never)}, ${v.summary}, now() + interval '30 minutes')
      returning id, expires_at`;
    await audit(ctx, "pending_action", r.id, "proposed", tool, tx);
    return r;
  });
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

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Db)) as Promise<T>;
}

/** Record the outcome and its audit row in one transaction, so neither is saved without the other. */
async function finish(ctx: AdminCtx, id: string, tool: string, status: "approved" | "failed", result: string) {
  await begin(async (tx) => {
    await tx`update admin_pending_actions set status = ${status}, result = ${result}, decided_at = now() where id = ${id}`;
    await audit(ctx, "pending_action", id, status, tool, tx);
  });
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
    const cancelled = await begin(async (tx) => {
      const rows = await tx<{ tool: string }[]>`
        update admin_pending_actions set status = 'cancelled', decided_at = now()
        where id = ${id} and status = 'pending' and expires_at > now() and actor_id = ${admin.id}
        returning tool`;
      if (rows.length) await audit(ctx, "pending_action", id, "cancelled", rows[0].tool, tx);
      return rows.length > 0;
    });
    if (!cancelled) return fail(NOT_CLAIMABLE);
    return ok("Cancelled.", { status: "cancelled", result: null });
  }
  if (decision !== "approve") return fail("Choose Approve or Cancel.");

  // Refuse before claiming when this server can't run the tool, so the row stays pending (it expires).
  const row = await getPending(id);
  const e = row && executors.get(row.tool);
  if (row && !e) return fail("This kind of request can't be approved right now.");

  // Claim-then-run. The claim autocommits on its own: run() does its own writes (and may call other
  // services), so it can't share the claim's transaction. That leaves a window: if the process dies
  // after the claim and before finish(), or finish() itself fails, the row stays 'approved' with
  // result null and no approved/failed audit row. The pages show that state as "outcome not recorded"
  // so nobody reads it as done, and the claim guarantees it is never run twice.
  const claimed = await sql()<{ tool: string; input: unknown; summary: string }[]>`
    update admin_pending_actions set status = 'approved', decided_at = now()
    where id = ${id} and status = 'pending' and expires_at > now() and actor_id = ${admin.id}
    returning tool, input, summary`;
  if (!claimed.length || !e) return fail(NOT_CLAIMABLE);
  const { tool, input, summary } = claimed[0];
  // run gets its own deep copy taken before validate, so a validate that mutates its argument can't
  // change what runs.
  const runInput = structuredClone(input);

  const failed = async (error: string) => {
    await finish(ctx, id, tool, "failed", error);
    return fail(error);
  };

  // Only the executor calls are inside the try, so a failure while recording an outcome is never
  // re-recorded as a second "failed".
  let v: Awaited<ReturnType<Executor["validate"]>>;
  let r: Result<unknown> | null = null;
  try {
    v = await e.validate(input, ctx);
    // Approve only what the admin saw: if the summary differs from the stored one, don't run.
    if (v.ok && v.summary === summary) r = await e.run(runInput, ctx);
  } catch (err) {
    // Log which request failed and the error type, never the input values (the message can echo them).
    const name = err instanceof Error ? err.name : typeof err;
    const code = (err as { code?: unknown })?.code;
    const at = err instanceof Error ? (err.stack?.split("\n").find((l) => l.trim().startsWith("at ")) ?? "").trim() : "";
    console.error(`[pending] ${tool} ${id} threw: ${name}${typeof code === "string" ? ` (${code})` : ""} ${at}`.trim());
    return await failed(RUN_ERROR);
  }
  if (!v.ok) return await failed(v.error);
  if (v.summary !== summary) return await failed(changed(v.summary));
  if (!r) return await failed(RUN_ERROR);
  if (!r.ok) return await failed(r.error);
  await finish(ctx, id, tool, "approved", r.message);
  return ok(r.message, { status: "approved", result: r.message });
}
