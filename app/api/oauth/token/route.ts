import { exchangeCode, refresh } from "@/lib/oauth";
import { mcpResource } from "@/lib/oauth-metadata";
import { clientIp, RateLimiter } from "@/lib/http";

// OAuth token endpoint (public clients, PKCE). Each call is handled exactly once: no retries here, because
// a replayed code or refresh token revokes the whole token family (see lib/oauth).
const limiter = new RateLimiter(20, 60_000);
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };
const MAX_BODY = 16_384;
const MAX_VALUE = 2048;

const error = (code: string, description?: string, status = 400) =>
  Response.json(description ? { error: code, error_description: description } : { error: code }, { status, headers: NO_STORE });

/** RFC 6749 section 3.2: form-encoded body only, every parameter at most once. Null when malformed. */
async function readForm(req: Request): Promise<Map<string, string> | null> {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY) return null;
  const out = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(text)) {
    if (out.has(k)) return null;
    out.set(k, v);
  }
  return out;
}

export async function POST(req: Request) {
  if (limiter.hit(clientIp(req.headers))) return error("slow_down", "Too many requests. Try again in a minute.", 429);
  const fd = await readForm(req);
  if (!fd) {
    return error("invalid_request", "Body must be application/x-www-form-urlencoded with each parameter at most once.");
  }
  const get = (k: string) => {
    const v = fd.get(k);
    return v !== undefined && v.length <= MAX_VALUE ? v : "";
  };
  const grant = get("grant_type");
  if (!grant) return error("invalid_request", "grant_type is required.");
  if (grant !== "authorization_code" && grant !== "refresh_token") return error("unsupported_grant_type");
  // RFC 8707: tokens are only ever for the MCP endpoint, so any other resource is refused.
  if (fd.has("resource") && fd.get("resource") !== mcpResource()) {
    return error("invalid_target", "resource must be this site's MCP endpoint.");
  }
  const clientId = get("client_id");

  if (grant === "authorization_code") {
    const code = get("code");
    const redirectUri = get("redirect_uri");
    const codeVerifier = get("code_verifier");
    if (!code || !clientId || !redirectUri || !codeVerifier) {
      return error("invalid_request", "code, client_id, redirect_uri and code_verifier are required.");
    }
    const res = await exchangeCode({ code, clientId, redirectUri, codeVerifier });
    return "error" in res ? error(res.error) : Response.json(res, { headers: NO_STORE });
  }
  const refreshToken = get("refresh_token");
  if (!refreshToken || !clientId) return error("invalid_request", "refresh_token and client_id are required.");
  const res = await refresh({ refreshToken, clientId });
  return "error" in res ? error(res.error) : Response.json(res, { headers: NO_STORE });
}
