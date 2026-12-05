import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { ShapeOutput, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { AdminCtx, Result } from "@/lib/admin/context";
import { proposeAction } from "@/lib/pending";

// Shared helpers for the tool files: one JSON text result per call, errors as isError with a plain
// message, and the approval-gated proposal shape.

export type Shape = ZodRawShapeCompat;

/** Per-request facts a tool may need beyond the admin context (the token, for per-token limits). */
export type ServerOpts = { tokenId: string };

export const json = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });

export const toolError = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** A Result from a lib/admin service as a tool result. */
export function fromResult(r: Result<unknown>): CallToolResult {
  if (!r.ok) return toolError(r.error);
  return json(r.data === undefined ? { message: r.message } : { message: r.message, ...asObject(r.data) });
}

const asObject = (d: unknown) => (d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : { data: d });

/**
 * Message for a thrown error. Service functions throw plain Errors with a message meant for the user
 * (bad filter, bad date); anything else (database errors carry a `code`) gets a generic message so no
 * SQL or internals reach the chat.
 */
function thrownMessage(e: unknown): string {
  if (e instanceof Error && e.constructor === Error && !("code" in e)) return e.message;
  return "Something went wrong on the server. Try again, or use /admin.";
}

export const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
export const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

/** Register a tool whose handler returns a CallToolResult; thrown errors become isError results. */
export function tool<S extends Shape>(
  server: McpServer,
  name: string,
  config: { title: string; description: string; input: S; annotations: ToolAnnotations },
  handler: (args: ShapeOutput<S>) => Promise<CallToolResult>,
): void {
  server.registerTool(
    name,
    { title: config.title, description: config.description, inputSchema: config.input, annotations: { title: config.title, ...config.annotations } },
    (async (args: ShapeOutput<S>) => {
      try {
        return await handler(args);
      } catch (e) {
        if (!(e instanceof Error && e.constructor === Error && !("code" in e))) {
          console.error(`[mcp] ${name} failed:`, e instanceof Error ? `${e.name} ${(e as { code?: string }).code ?? ""}` : typeof e);
        }
        return toolError(thrownMessage(e));
      }
    }) as never,
  );
}

export const PROPOSAL_NOTE = "Nothing has changed yet. Open the link to approve.";

/** Store an approval-gated action and return the link for the admin; nothing changes until they approve. */
export async function propose(ctx: AdminCtx, name: string, input: unknown): Promise<CallToolResult> {
  const r = await proposeAction(ctx, name, input);
  if (!r.ok) return toolError(r.error);
  const d = r.data!;
  return json({ approval_url: d.url, summary: d.summary, expires_at: d.expiresAt, note: PROPOSAL_NOTE });
}
