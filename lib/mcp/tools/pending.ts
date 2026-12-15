import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AdminCtx } from "@/lib/admin/context";
import { getPending } from "@/lib/pending";
import { json, READ, tool, toolError } from "@/lib/mcp/util";

// The state of an approval request made through Claude. Only the calling admin's own requests are
// visible, and only the summary is returned, never the stored input.

const NOT_FOUND = "Approval request not found.";

export function register(server: McpServer, ctx: AdminCtx): void {
  tool(
    server,
    "pending_action_get",
    {
      title: "Check an approval request",
      description:
        "Whether a change that needed approval is still waiting, was approved (and what happened), cancelled, failed or expired. " +
        "Pass the id at the end of the approval_url.",
      input: { id: z.string().max(64).uuid().describe("The id at the end of the approval_url.") },
      annotations: READ,
    },
    async (a) => {
      const row = await getPending(a.id);
      if (!row || row.actor_id !== ctx.actor.id) return toolError(NOT_FOUND);
      const unrecorded = row.status === "approved" && row.result === null;
      return json({
        id: row.id,
        tool: row.tool,
        status: row.status,
        summary: row.summary,
        result: unrecorded ? "Approved, but the outcome wasn't recorded. Check the record in /admin before trying again." : row.result,
        created_at: row.created_at,
        expires_at: row.expires_at,
        decided_at: row.decided_at,
      });
    },
  );
}
