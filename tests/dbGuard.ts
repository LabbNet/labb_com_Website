// Refuses any database URL that is not exactly the local throwaway test Postgres. The `postgres`
// driver honours query params such as ?host= and ?port=, so the whole URL is pinned, not just the host.
export const TEST_DB_NAME = "labb_lc_test";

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
  if (u.port !== "55433") problems.push(`port "${u.port}"`);
  if (u.pathname !== `/${TEST_DB_NAME}`) problems.push(`database "${u.pathname}"`);
  if (u.search !== "") problems.push("query parameters");
  if (u.hash !== "") problems.push("fragment");
  if (problems.length) {
    throw new Error(
      `TEST_DATABASE_URL must be postgres://…@127.0.0.1:55433/${TEST_DB_NAME} with no query; bad ${problems.join(", ")}`,
    );
  }
}
