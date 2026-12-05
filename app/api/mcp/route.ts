import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { clientIp, RateLimiter } from "@/lib/http";
import { buildMcpServer } from "@/lib/mcp/server";
import { verifyAccessToken } from "@/lib/oauth";
import { site } from "@/lib/site";

// The admin MCP endpoint (Streamable HTTP, stateless, JSON responses). Every request carries an OAuth
// bearer token; the token's admin is re-checked in the database on each call.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const limiter = new RateLimiter(120, 60_000);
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

function bearer(req: Request): string | null {
  const m = /^Bearer ([\x21-\x7e]+)$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1] : null;
}

export async function POST(req: Request): Promise<Response> {
  const token = bearer(req);
  const auth = token ? await verifyAccessToken(token) : null;
  if (!auth) return unauthorized();

  if (limiter.blocked(auth.tokenId)) {
    return new Response(JSON.stringify({ error: "Too many requests. Wait a minute." }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "60" },
    });
  }
  limiter.record(auth.tokenId);

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) {
    return new Response(JSON.stringify({ error: "Request too large." }), { status: 413, headers: { "Content-Type": "application/json" } });
  }

  const ip = clientIp(req.headers);
  const ctx = {
    actor: { id: auth.member.id, name: auth.member.name, email: auth.member.email },
    channel: "claude" as const,
    ip: ip === "unknown" ? null : ip,
  };
  const server = buildMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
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

export async function GET(): Promise<Response> {
  return notAllowed();
}

export async function DELETE(): Promise<Response> {
  return notAllowed();
}
