import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { scheduledEmail } from "@/lib/handoverJobs";
import { makeQuote, resetDb } from "./helpers";

// Clients and leads never see the billing system's name.
beforeEach(resetDb);

describe("no Freddy in client-facing text", () => {
  it("the scheduled email", async () => {
    const { q, lead, items } = await makeQuote({ status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z") });
    const m = scheduledEmail(q, lead, items);
    for (const part of [m.subject, m.html, m.text]) expect(part).not.toMatch(/freddy/i);
  });

  it.each(["app/quote/[token]/page.tsx", "components/QuoteOrder.tsx", "app/api/quote/route.ts"])("the source of %s", (f) => {
    expect(readFileSync(join(process.cwd(), f), "utf8")).not.toMatch(/freddy/i);
  });
});
