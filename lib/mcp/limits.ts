import "server-only";
import { RateLimiter } from "@/lib/http";

// Per-token limits (in memory, per instance): 120 /api/mcp requests a minute, and 10 campaign test
// sends an hour (counted inside the campaign_send_test tool). Per IP, before any token is checked:
// 60 failed authentications a minute, then every request from that IP waits.
let limiter = new RateLimiter(120, 60_000);
let testSends = new RateLimiter(10, 3_600_000);
let authFailures = new RateLimiter(60, 60_000);

/** True when this IP already failed authentication 60 times in the last minute (checked on every request). */
export function authBlocked(ip: string): boolean {
  return authFailures.blocked(ip);
}

/** Records one failed authentication from this IP. Successful requests are never recorded. */
export function recordAuthFailure(ip: string): void {
  authFailures.record(ip);
}

/** Records the call and returns false when the token is already at its limit. */
export function allowMcpCall(tokenId: string): boolean {
  if (limiter.blocked(tokenId)) return false;
  limiter.record(tokenId);
  return true;
}

/** Records a campaign test send and returns false when the token already sent 10 in the last hour. */
export function allowTestSend(tokenId: string): boolean {
  if (testSends.blocked(tokenId)) return false;
  testSends.record(tokenId);
  return true;
}

/** Tests only: token ids restart when the test database is reset, so start each test with a clean window. */
export function resetMcpLimits(): void {
  limiter = new RateLimiter(120, 60_000);
  testSends = new RateLimiter(10, 3_600_000);
  authFailures = new RateLimiter(60, 60_000);
}
