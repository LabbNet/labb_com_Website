import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AdminCtx } from "@/lib/admin/context";
import { getQuote, searchQuotes } from "@/lib/admin/reads";
import { QUOTE_STATUSES } from "@/lib/quotes";
import { json, READ, tool, toolError } from "@/lib/mcp/util";

const STATUS = z.enum(QUOTE_STATUSES.map((s) => s.value) as [string, ...string[]]);

export function register(server: McpServer, _ctx: AdminCtx): void {
  void _ctx;
  tool(
    server,
    "quotes_search",
    {
      title: "Search quotes",
      description: "CPP partner quotes, newest first. Read only. At most 200 rows per call (default 50).",
      input: {
        q: z.string().max(80).optional().describe("Text in partner name or clinic, lead name or company, or state."),
        status: STATUS.optional(),
        memberId: z.string().max(64).uuid().optional().describe("Only quotes by this CPP partner."),
        limit: z.number().int().optional().describe("Rows to return, 1 to 200 (default 50)."),
      },
      annotations: READ,
    },
    async (a) => {
      const quotes = await searchQuotes({ q: a.q, status: a.status, memberId: a.memberId, limit: a.limit });
      return json({ count: quotes.length, quotes });
    },
  );

  tool(
    server,
    "quote_get",
    {
      title: "Get a quote",
      description: "One quote with its line items, totals (cents and dollars), the partner and the lead.",
      input: { quoteId: z.union([z.number().int().positive(), z.string().max(18).regex(/^\d{1,18}$/)]) },
      annotations: READ,
    },
    async (a) => {
      const q = await getQuote(String(a.quoteId));
      return q ? json(q) : toolError("Quote not found.");
    },
  );
}
