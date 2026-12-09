import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { makeQuote, resetDb } from "./helpers";

beforeEach(resetDb);

const NEW_COLUMNS = [
  "flow", "start_date", "stripe_payment_method", "card_session", "consent_text", "consent_at", "handover_body",
  "handover_attempts", "handover_next_at", "handover_claimed_at", "handover_error", "handover_result",
  "handover_alerted_at", "started_at",
];

describe("migration 109", () => {
  it.each(["scheduled", "started", "handover_failed"])("accepts status %s", async (status) => {
    const { q } = await makeQuote({ status });
    expect(q.status).toBe(status);
  });

  it("rejects an unknown status", async () => {
    await expect(makeQuote({ status: "bogus" })).rejects.toThrow(/sales_quotes_status_check/);
  });

  it("rejects an unknown flow and allows null and both known flows", async () => {
    await expect(makeQuote({ flow: "other" as never })).rejects.toThrow(/sales_quotes_flow_check/);
    for (const flow of [null, "checkout", "lead-to-client"] as const) {
      const { q } = await makeQuote({ flow });
      expect(q.flow).toBe(flow);
    }
  });

  it("adds every new column", async () => {
    const rows = await sql()<{ column_name: string }[]>`
      select column_name from information_schema.columns where table_schema = 'public' and table_name = 'sales_quotes'`;
    const have = new Set(rows.map((r) => r.column_name));
    for (const c of NEW_COLUMNS) expect(have.has(c), c).toBe(true);
  });

  it("defaults handover_attempts to 0", async () => {
    const { q } = await makeQuote();
    expect(q.handover_attempts).toBe(0);
  });
});
