// Shared secrets for the server-to-server links with Labb's billing system (contract C3 and C4).
// A secret counts only when it is at least 32 characters after trimming. Comparison hashes both
// sides with sha256 first, so timingSafeEqual always sees equal lengths and leaks no length.
import { createHash, timingSafeEqual } from "node:crypto";

export const MIN_SECRET_LENGTH = 32;

export type SecretCheck = "ok" | "not_configured" | "unauthorized";

/** The trimmed secret when it is long enough, else null (treated as not configured). */
export function configuredSecret(envValue: string | undefined): string | null {
  const v = (envValue ?? "").trim();
  return v.length >= MIN_SECRET_LENGTH ? v : null;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** Checks a caller's secret against the configured one in constant time. */
export function checkSecret(envValue: string | undefined, given: string | null): SecretCheck {
  const want = configuredSecret(envValue);
  if (!want) return "not_configured";
  if (!given) return "unauthorized";
  return timingSafeEqual(digest(want), digest(given)) ? "ok" : "unauthorized";
}

/** 503 {"error":"not_configured"} or 401 {"error":"unauthorized"}, never cached. */
export function secretError(r: Exclude<SecretCheck, "ok">): Response {
  return Response.json(
    { error: r },
    { status: r === "not_configured" ? 503 : 401, headers: { "Cache-Control": "no-store" } },
  );
}
