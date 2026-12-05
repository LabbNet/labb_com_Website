import { describe, it, expect, afterAll } from "vitest";
import { sql } from "@/lib/db";
import { assertConnectedToTestDb } from "./helpers";

describe("resetDb database-name guard", () => {
  afterAll(async () => {
    await sql().end();
    globalThis.__labbSql = undefined;
  });

  it("passes on the local test database", async () => {
    await expect(assertConnectedToTestDb(sql())).resolves.toBeUndefined();
  });

  it("throws when connected to any other database", async () => {
    const fake = (async () => [{ db: "labb" }]) as unknown as Parameters<typeof assertConnectedToTestDb>[0];
    await expect(assertConnectedToTestDb(fake)).rejects.toThrow(/labb_lc_test/);
  });
});
