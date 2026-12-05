import { registerClient } from "@/lib/oauth";
import { clientIp, RateLimiter } from "@/lib/http";

// RFC 7591 dynamic client registration. Public clients only (PKCE, no secret); redirect URIs are limited
// to Claude's callbacks and canonical http loopback URIs by lib/oauth registerClient.
const limiter = new RateLimiter(20, 60_000);
const MAX_BODY = 20_000;
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

const error = (status: number, code: string, description: string) =>
  Response.json({ error: code, error_description: description }, { status, headers: NO_STORE });

export async function POST(req: Request) {
  if (limiter.hit(clientIp(req.headers))) return error(429, "slow_down", "Too many registrations. Try again in a minute.");
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return error(400, "invalid_client_metadata", "Request body is too large.");
    body = JSON.parse(text);
  } catch {
    return error(400, "invalid_client_metadata", "Body must be JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return error(400, "invalid_client_metadata", "Body must be a JSON object.");
  const b = body as { client_name?: unknown; redirect_uris?: unknown };
  const res = await registerClient({
    client_name: typeof b.client_name === "string" ? b.client_name : undefined,
    redirect_uris: Array.isArray(b.redirect_uris) ? (b.redirect_uris as string[]) : [],
  });
  if ("error" in res) return error(400, "invalid_redirect_uri", res.error);
  return Response.json(
    {
      client_id: res.client_id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: res.client_name,
      redirect_uris: res.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: NO_STORE },
  );
}
