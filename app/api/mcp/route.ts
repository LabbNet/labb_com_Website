import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { clientIp } from "@/lib/http";
import { allowMcpCall, authBlocked, recordAuthFailure } from "@/lib/mcp/limits";
import { buildMcpServer } from "@/lib/mcp/server";
import { verifyAccessToken } from "@/lib/oauth";
import { site } from "@/lib/site";

// The admin MCP endpoint (Streamable HTTP, stateless, JSON responses). Every request carries an OAuth
// bearer token; the token's admin is re-checked in the database on each call.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY = 2_000_000;

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "invalid_token" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer resource_metadata="${site.url}/.well-known/oauth-protected-resource/api/mcp"`,
      "Cache-Control": "no-store",
    },
  });
}

const tooLarge = () =>
  new Response(JSON.stringify({ error: "Request too large." }), { status: 413, headers: { "Content-Type": "application/json" } });

/** The body as text, or null once more than max bytes have arrived (the rest is not read). */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function rpcError(status: number, code: number, message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function bearer(req: Request): string | null {
  const m = /^Bearer ([\x21-\x7e]+)$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

const tooMany = () =>
  new Response(JSON.stringify({ error: "Too many requests. Wait a minute." }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": "60" },
  });

type Auth = NonNullable<Awaited<ReturnType<typeof verifyAccessToken>>>;

/**
 * The caller's IP, or null when it can't be determined: no client-IP header (clientIp's "unknown"), or
 * a header whose value is empty or literally "unknown".
 *
 * The per-IP failure limit relies on Cloudflare setting cf-connecting-ip on every request (clientIp
 * reads it first). Off Cloudflare that header is whatever the client sends, so a caller could rotate it
 * to dodge the limit; with no header at all the limit is skipped rather than putting every headerless
 * caller, a legitimate admin included, into one shared bucket.
 */
function knownIp(req: Request): string | null {
  const ip = clientIp(req.headers).trim();
  return !ip || ip.toLowerCase() === "unknown" ? null : ip;
}

/**
 * The bearer token's admin, or the response to send instead. An IP with 60 failed authentications in
 * the last minute is refused before its token is even looked at; only failures are recorded. When the
 * IP can't be determined (see knownIp) the per-IP limit is not applied at all.
 */
async function authenticate(req: Request): Promise<{ auth: Auth } | { refuse: Response }> {
  const ip = knownIp(req);
  if (ip && authBlocked(ip)) return { refuse: tooMany() };
  const token = bearer(req);
  const auth = token ? await verifyAccessToken(token) : null;
  if (!auth) {
    if (ip) recordAuthFailure(ip);
    return { refuse: unauthorized() };
  }
  return { auth };
}

export async function POST(req: Request): Promise<Response> {
  const a = await authenticate(req);
  if ("refuse" in a) return a.refuse;
  const { auth } = a;

  if (!allowMcpCall(auth.tokenId)) return tooMany();

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return tooLarge();

  // Read the body here, counting the bytes actually received (a chunked body has no content-length),
  // so a JSON-RPC batch never reaches the transport (MCP 2025-06 dropped batching).
  const text = await readCapped(req, MAX_BODY);
  if (text === null) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return rpcError(400, -32700, "Parse error: Invalid JSON");
  }
  if (Array.isArray(body)) return rpcError(400, -32600, "Batch requests are not supported");

  const ctx = {
    actor: { id: auth.member.id, name: auth.member.name, email: auth.member.email },
    channel: "claude" as const,
    ip: knownIp(req),
  };
  const server = buildMcpServer(ctx, { tokenId: auth.tokenId });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req, { parsedBody: body });
  } finally {
    void server.close();
  }
}

function notAllowed(): Response {
  return new Response(JSON.stringify({ error: "Method not allowed. This server is stateless; use POST." }), {
    status: 405,
    headers: { "Content-Type": "application/json", Allow: "POST" },
  });
}

// Every method authenticates first (and counts toward the per-IP failure limit), so an unauthenticated
// caller learns nothing beyond the 401.
export async function GET(req: Request): Promise<Response> {
  const a = await authenticate(req);
  return "refuse" in a ? a.refuse : notAllowed();
}

export async function DELETE(req: Request): Promise<Response> {
  const a = await authenticate(req);
  return "refuse" in a ? a.refuse : notAllowed();
}
