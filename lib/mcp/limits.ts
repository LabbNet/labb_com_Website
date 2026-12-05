import "server-only";
import { RateLimiter } from "@/lib/http";

// Per-token request limit for /api/mcp (in memory, per instance): 120 calls a minute.
let limiter = new RateLimiter(120, 60_000);

/** Records the call and returns false when the token is already at its limit. */
export function allowMcpCall(tokenId: string): boolean {
  if (limiter.blocked(tokenId)) return false;
  limiter.record(tokenId);
  return true;
}

/** Tests only: token ids restart when the test database is reset, so start each test with a clean window. */
export function resetMcpLimits(): void {
  limiter = new RateLimiter(120, 60_000);
}
