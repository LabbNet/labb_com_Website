import { describe, it, expect } from "vitest";
import { assertTestDatabaseUrl } from "./dbGuard";

const OK = "postgres://labb:labbtest@127.0.0.1:55433/labb_lc_test";

describe("assertTestDatabaseUrl", () => {
  it("accepts the local test database", () => {
    expect(() => assertTestDatabaseUrl(OK)).not.toThrow();
  });

  it("accepts the admin MCP test database on its own port", () => {
    expect(() => assertTestDatabaseUrl("postgres://labb:labbtest@127.0.0.1:55432/labb_mcp_test")).not.toThrow();
  });

  it.each([
    ["a ?host= redirect", `${OK}?host=example.invalid`],
    ["a ?port= redirect", `${OK}?port=5432`],
    ["a database on the other test port", "postgres://labb:labbtest@127.0.0.1:55432/labb_lc_test"],
    ["the MCP database on the default port", "postgres://labb:labbtest@127.0.0.1:55433/labb_mcp_test"],
    ["the wrong port", "postgres://labb:labbtest@127.0.0.1:5432/labb_lc_test"],
    ["the wrong database", "postgres://labb:labbtest@127.0.0.1:55433/labb"],
    ["a remote host", "postgres://labb:labbtest@db.example.com:55433/labb_lc_test"],
    ["a non-postgres protocol", "mysql://127.0.0.1:55433/labb_lc_test"],
  ])("rejects %s", (_label, url) => {
    expect(() => assertTestDatabaseUrl(url)).toThrow();
  });
});
