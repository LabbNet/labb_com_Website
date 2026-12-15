import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AdminCtx } from "@/lib/admin/context";
import { CPP_STATUSES, getMemberDetail, MEMBER_NOT_FOUND, searchMembers, TERMINATE_WEB_ONLY } from "@/lib/admin/members";
import { DESTRUCTIVE, json, propose, READ, tool, toolError, WRITE } from "@/lib/mcp/util";

// Member reads and the approval-gated member changes. No tool here (or anywhere in lib/mcp) resets a
// password, changes admin access or returns a setup/reset link. Invites only go out by email.
// Labb admin and reader accounts are never found by these tools (lib/admin/members hides them).

const MEMBER_ID = z.string().max(64).uuid().describe("Member id from members_search.");
const DAY = z.string().max(10).regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-03-31.");

const NEEDS_APPROVAL = "Nothing changes until the admin opens the returned approval_url and approves it.";

export function register(server: McpServer, ctx: AdminCtx): void {
  tool(
    server,
    "members_search",
    {
      title: "Search members",
      description: "Accounts: CPP members, their sales reps and course learners (never Labb admins). At most 200 rows per call (default 50).",
      input: {
        q: z.string().max(80).optional().describe("Text in name, email, username or clinic."),
        role: z.enum(["member", "learner", "rep"]).optional(),
        status: z.enum(["invited", "active", "disabled"]).optional(),
        cpp: z.enum(CPP_STATUSES).optional().describe("CPP program status (members only)."),
        limit: z.number().int().optional().describe("Rows to return, 1 to 200 (default 50)."),
      },
      annotations: READ,
    },
    async (a) => {
      const members = await searchMembers({ q: a.q, role: a.role, status: a.status, cpp: a.cpp, limit: a.limit });
      return json({ count: members.length, members });
    },
  );

  tool(
    server,
    "member_get",
    {
      title: "Get a member",
      description: "One account: profile, recent history, contract list (no files), quotes and number of leads passed to them.",
      input: { memberId: MEMBER_ID },
      annotations: READ,
    },
    async (a) => {
      const m = await getMemberDetail(a.memberId);
      return m ? json(m) : toolError(MEMBER_NOT_FOUND);
    },
  );

  tool(
    server,
    "member_create",
    {
      title: "Create a CPP member (needs approval)",
      description: `Ask to create a CPP member account and email them a setup link. Requires email to be set up. ${NEEDS_APPROVAL}`,
      input: {
        name: z.string().min(1).max(120),
        email: z.string().min(3).max(160),
        clinic: z.string().max(160).optional(),
        username: z.string().max(40).optional().describe("Leave out to pick one from the name."),
        cppStart: DAY.optional().describe("CPP program start date."),
      },
      annotations: WRITE,
    },
    async (a) => {
      const input: Record<string, string> = { name: a.name, email: a.email };
      if (a.clinic !== undefined) input.clinic = a.clinic;
      if (a.username !== undefined) input.username = a.username;
      if (a.cppStart !== undefined) input.cppStart = a.cppStart;
      return propose(ctx, "member_create", input);
    },
  );

  tool(
    server,
    "member_resend_invite",
    {
      title: "Re-send a setup email (needs approval)",
      description: `Ask to email an invited member a new setup link. Requires email to be set up. ${NEEDS_APPROVAL}`,
      input: { memberId: MEMBER_ID },
      annotations: WRITE,
    },
    async (a) => propose(ctx, "member_resend_invite", { memberId: a.memberId }),
  );

  tool(
    server,
    "member_disable",
    {
      title: "Disable a member (needs approval)",
      description: `Ask to disable a member account and sign them out everywhere. ${NEEDS_APPROVAL}`,
      input: { memberId: MEMBER_ID },
      annotations: DESTRUCTIVE,
    },
    async (a) => propose(ctx, "member_disable", { memberId: a.memberId }),
  );

  tool(
    server,
    "member_enable",
    {
      title: "Re-enable a member (needs approval)",
      description: `Ask to re-enable a disabled member account. ${NEEDS_APPROVAL}`,
      input: { memberId: MEMBER_ID },
      annotations: WRITE,
    },
    async (a) => propose(ctx, "member_enable", { memberId: a.memberId }),
  );

  tool(
    server,
    "member_set_cpp_program",
    {
      title: "Set a member's CPP program (needs approval)",
      description:
        `Ask to set a CPP member's program start date, program status (active, inactive or prospect) and/or CPP fee status. ` +
        `Leave a field out to keep its current value; pass start: null to clear the start date, feeStatus: "unknown" to clear the fee status. ` +
        `Terminating a contract is web only. ${NEEDS_APPROVAL}`,
      input: {
        memberId: MEMBER_ID,
        start: DAY.nullable().optional(),
        status: z.enum(CPP_STATUSES).optional(),
        feeStatus: z.enum(["current", "past_due", "not_billed", "unknown"]).optional(),
      },
      annotations: WRITE,
    },
    async (a) => {
      if (a.start === undefined && a.status === undefined && a.feeStatus === undefined) {
        return toolError("Give a start date, a program status, a fee status, or any of them.");
      }
      if (a.status === "terminated") return toolError(TERMINATE_WEB_ONLY);
      const m = await getMemberDetail(a.memberId);
      if (!m) return toolError(MEMBER_NOT_FOUND);
      // The record as it is now. The approval runs only if it still says this; what was left out keeps it.
      const from = { start: m.member.cpp_start_date, status: m.member.cpp_status, fee: m.member.cpp_fee_status ?? null };
      const start = a.start === undefined ? from.start : a.start;
      const status = a.status ?? from.status;
      const fee = a.feeStatus === undefined ? from.fee : a.feeStatus === "unknown" ? null : a.feeStatus;
      return propose(ctx, "member_set_cpp_program", { memberId: a.memberId, start, status, fee, from });
    },
  );
}
