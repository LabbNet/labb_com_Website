import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import { assertConnectedToTestDb, resetDb, resetDbUsing } from "./helpers";

type Db = Parameters<typeof resetDbUsing>[0];

/** A stand-in connection that reports `dbName` from current_database() and records unsafe() calls. */
function fakeDb(dbName: string) {
  const unsafeCalls: string[] = [];
  const db = Object.assign(async () => [{ db: dbName }], {
    unsafe: async (q: string) => {
      unsafeCalls.push(q);
      return [];
    },
  }) as unknown as Db;
  return { db, unsafeCalls };
}

describe("resetDb database-name guard", () => {
  beforeEach(resetDb); // the zero-arg contract later tasks rely on
  afterAll(async () => {
    await sql().end();
    globalThis.__labbSql = undefined;
  });

  it("passes on the local test database", async () => {
    await expect(assertConnectedToTestDb(sql())).resolves.toBeUndefined();
    await expect(resetDb()).resolves.toBeUndefined();
  });

  it("refuses to truncate when connected to any other database", async () => {
    const { db, unsafeCalls } = fakeDb("labb");
    await expect(resetDbUsing(db)).rejects.toThrow(/labb_lc_test/);
    expect(unsafeCalls).toEqual([]);
  });
});
