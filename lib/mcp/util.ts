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

// ---- Output scrub ----
// Stored text (lead messages, notes, page paths) is written by the public and could carry a live link
// such as /account/setup?token=... Every tool's output goes through this: token= values (and their
// percent-encoded form token%3D, as in a ?next= link) become [removed], and keys that name a password
// hash, session version, token, secret or password are dropped wherever an object carries them.

const TOKEN_PARAM = /(token=)[^&\s"'<>]+/gi;
// The encoded value runs until an encoded (%26) or plain &, so the rest of the link stays readable.
// "[removed]" itself never matches, so scrubbing twice changes nothing more.
const TOKEN_PARAM_ENCODED = /token%3d(?!\[removed\])(?:(?!%26)[^&\s"'<>])+/gi;

/** Keys dropped in any case: password_hash, session_version, and any token / secret / password name. */
const DROPPED_KEY = /^(password_hash|session_version)$|(^|_)(token|secret|password)(_|$)|_token$|token_/i;
/**
 * Output keys that match DROPPED_KEY but are known to be safe. Empty on purpose: every tool's output
 * was checked (the full test suite, logging each key the pattern matches, plus a source scan of
 * lib/admin, lib/mcp/tools and lib/pending), and no legitimate key matches. Add one here only with a
 * reason.
 */
const SAFE_KEYS = new Set<string>();

const dropKey = (k: string) => DROPPED_KEY.test(k) && !SAFE_KEYS.has(k);

/** Replaces the value after every token= (and token%3D) in a piece of text. */
export const scrubText = (text: string): string =>
  text.replace(TOKEN_PARAM, "$1[removed]").replace(TOKEN_PARAM_ENCODED, "token%3D[removed]");

const isPlain = (v: object) => {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/**
 * A copy of a value with every string (and key) scrubbed and the dropped keys removed at any depth. Done on values
 * before JSON.stringify, never on the JSON text, so a hostile quote or backslash can't break the JSON.
 * Dates and other non-plain objects pass through to their own toJSON.
 */
export function scrubValue(v: unknown): unknown {
  if (typeof v === "string") return scrubText(v);
  if (Array.isArray(v)) return v.map(scrubValue);
  if (v && typeof v === "object" && isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!dropKey(k)) out[scrubText(k)] = scrubValue(x);
    return out;
  }
  return v;
}

export const json = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(scrubValue(data), null, 2) }] });

export const toolError = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: scrubText(message) }] });

/** The last line of defense in tool(): every text item of a result, JSON re-scrubbed as values, anything else as text. */
function scrubResult(r: CallToolResult): CallToolResult {
  return {
    ...r,
    content: r.content.map((c) => {
      if (c.type !== "text") return c;
      let parsed: unknown;
      try {
        parsed = JSON.parse(c.text);
      } catch {
        return { ...c, text: scrubText(c.text) };
      }
      return { ...c, text: JSON.stringify(scrubValue(parsed), null, 2) };
    }),
  };
}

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
        return scrubResult(await handler(args));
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
