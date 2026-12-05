import { describe, it, expect, afterAll } from "vitest";
import { sql } from "@/lib/db";

const TABLES = ["admin_events", "oauth_clients", "oauth_codes", "oauth_tokens", "admin_pending_actions"];

describe("018_admin_mcp migration", () => {
  afterAll(async () => {
    await sql().end();
    globalThis.__labbSql = undefined;
  });

  it("creates the MCP tables", async () => {
    for (const t of TABLES) {
      const [row] = await sql()`select to_regclass(${t})::text as reg`;
      expect(row.reg, t).toBe(t);
    }
  });
});
