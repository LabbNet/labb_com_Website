import { exchangeCode, refresh } from "@/lib/oauth";
import { clientIp, RateLimiter } from "@/lib/http";

// OAuth token endpoint (public clients, PKCE). Each call is handled exactly once: no retries here, because
// a replayed code or refresh token revokes the whole token family (see lib/oauth).
const limiter = new RateLimiter(20, 60_000);
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

const error = (code: string, description?: string, status = 400) =>
  Response.json(description ? { error: code, error_description: description } : { error: code }, { status, headers: NO_STORE });

export async function POST(req: Request) {
  if (limiter.hit(clientIp(req.headers))) return error("slow_down", "Too many requests. Try again in a minute.", 429);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return error("invalid_request", "Body must be application/x-www-form-urlencoded.");
  }
  const get = (k: string) => {
    const v = fd.get(k);
    return typeof v === "string" && v.length <= 2048 ? v : "";
  };
  const grant = get("grant_type");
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
  if (grant === "refresh_token") {
    const refreshToken = get("refresh_token");
    if (!refreshToken || !clientId) return error("invalid_request", "refresh_token and client_id are required.");
    const res = await refresh({ refreshToken, clientId });
    return "error" in res ? error(res.error) : Response.json(res, { headers: NO_STORE });
  }
  return error("unsupported_grant_type");
}
