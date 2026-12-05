import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  analyticsBreakdown,
  analyticsDaily,
  analyticsEntryPages,
  analyticsLive,
  analyticsSignedIn,
  analyticsSummary,
  analyticsTopPages,
  BREAKDOWNS,
} from "@/lib/admin/reads";
import { json, READ, tool } from "@/lib/mcp/util";

// Site analytics, the numbers behind /admin/analytics. Aggregates only: no visitor or session ids, no IPs.

const RANGE = z.enum(["7", "30", "90", "365"]).default("30").describe('Days back: "7", "30" (default), "90" or "365".');
const STAFF = z.boolean().optional().describe("Include Labb admins' own browsing (default false).");
const LIMIT = (def: number) => z.number().int().optional().describe(`Rows to return, 1 to 200 (default ${def}).`);

export function register(server: McpServer): void {
  tool(
    server,
    "analytics_summary",
    {
      title: "Analytics summary",
      description:
        "Visitors, page views, visits, average time on page, bounce rate, signed-in members and returning visitors for the range, " +
        "the same numbers for the period just before it, and the change in percent. Also visitors in the last 30 minutes.",
      input: { range: RANGE, staff: STAFF },
      annotations: READ,
    },
    async (a) => json(await analyticsSummary({ range: a.range, staff: a.staff })),
  );

  tool(
    server,
    "analytics_daily",
    {
      title: "Analytics by day",
      description: "Page views and visitors for each day in the range (US Eastern days).",
      input: { range: RANGE, staff: STAFF },
      annotations: READ,
    },
    async (a) => json(await analyticsDaily({ range: a.range, staff: a.staff })),
  );

  tool(
    server,
    "analytics_top_pages",
    {
      title: "Top pages",
      description: "Most viewed pages in the range, with visitors and average time on page.",
      input: { range: RANGE, staff: STAFF, limit: LIMIT(25) },
      annotations: READ,
    },
    async (a) => json(await analyticsTopPages({ range: a.range, staff: a.staff, limit: a.limit })),
  );

  tool(
    server,
    "analytics_entry_pages",
    {
      title: "Entry pages",
      description: "The pages visits started on in the range, by number of visits.",
      input: { range: RANGE, staff: STAFF, limit: LIMIT(10) },
      annotations: READ,
    },
    async (a) => json(await analyticsEntryPages({ range: a.range, staff: a.staff, limit: a.limit })),
  );

  tool(
    server,
    "analytics_breakdown",
    {
      title: "Analytics breakdown",
      description: "Visitors and views grouped by referrer site, device, browser, operating system, UTM campaign or UTM source.",
      input: { by: z.enum(BREAKDOWNS), range: RANGE, staff: STAFF, limit: LIMIT(10) },
      annotations: READ,
    },
    async (a) => json(await analyticsBreakdown({ by: a.by, range: a.range, staff: a.staff, limit: a.limit })),
  );

  tool(
    server,
    "analytics_live",
    {
      title: "Live visitors",
      description: "Visitors in the last 30 minutes (Labb admins left out) and the pages they are on.",
      input: {},
      annotations: READ,
    },
    async () => json(await analyticsLive()),
  );

  tool(
    server,
    "analytics_signed_in",
    {
      title: "Signed-in activity",
      description: "Signed-in members, learners and admins seen in the range: views, visits, site areas, most viewed page and last seen.",
      input: { range: RANGE, staff: STAFF, limit: LIMIT(50) },
      annotations: READ,
    },
    async (a) => json(await analyticsSignedIn({ range: a.range, staff: a.staff, limit: a.limit })),
  );
}
