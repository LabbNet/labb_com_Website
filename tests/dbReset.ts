// Test-DB reset helpers. Kept apart from tests/helpers.ts so tests/setup.ts can use them without
// loading app modules (a module loaded by a setup file can't be replaced by a test file's vi.mock).
import type { sql } from "@/lib/db";
import { TEST_DB_NAMES } from "./dbGuard";

type Db = ReturnType<typeof sql>;

/** Throws unless the live connection is to the local test database (checked by the server, not the URL). */
export async function assertConnectedToTestDb(db: Db): Promise<void> {
  const [row] = await db<{ db: string }[]>`select current_database() as db`;
  if (!row?.db || !TEST_DB_NAMES.includes(row.db)) {
    throw new Error(`Refusing to touch database "${row?.db}": tests may only use ${TEST_DB_NAMES.join(" or ")}`);
  }
}

/** Empties every app table (keeps schema_migrations) and restarts identities; refuses before any TRUNCATE unless it is the test DB. */
export async function resetDbUsing(db: Db): Promise<void> {
  await assertConnectedToTestDb(db);
  const rows = await db<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
  if (!rows.length) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(", ");
  await db.unsafe(`truncate table ${list} restart identity cascade`);
}
