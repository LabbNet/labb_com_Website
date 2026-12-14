// Refuses any database URL that is not exactly the local throwaway test Postgres. The `postgres`
// driver honours query params such as ?host= and ?port=, so the whole URL is pinned, not just the host.
export const TEST_DB_NAME = "labb_lc_test";

// The only local throwaway test databases, each pinned to its own port. labb_lc_test is the default;
// labb_mcp_test (container labb-mcp-test-pg) lets the admin MCP branch test without sharing it.
export const TEST_TARGETS = [
  { port: "55433", db: TEST_DB_NAME },
  { port: "55432", db: "labb_mcp_test" },
] as const;
export const TEST_DB_NAMES: readonly string[] = TEST_TARGETS.map((t) => t.db);

export function assertTestDatabaseUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid URL");
  }
  const problems: string[] = [];
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") problems.push(`protocol "${u.protocol}"`);
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") problems.push(`host "${u.hostname}"`);
  if (!TEST_TARGETS.some((t) => t.port === u.port && u.pathname === `/${t.db}`)) problems.push(`port "${u.port}" with database "${u.pathname}"`);
  if (u.search !== "") problems.push("query parameters");
  if (u.hash !== "") problems.push("fragment");
  if (problems.length) {
    throw new Error(
      `TEST_DATABASE_URL must be ${TEST_TARGETS.map((t) => `postgres://…@127.0.0.1:${t.port}/${t.db}`).join(" or ")} with no query; bad ${problems.join(", ")}`,
    );
  }
}
