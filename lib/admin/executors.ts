import "server-only";
import { hasExecutor, registerExecutor, type Executor } from "@/lib/pending";
import { leadExecutors } from "@/lib/admin/leads";
import { memberExecutors } from "@/lib/admin/members";
import { campaignExecutors } from "@/lib/admin/campaigns";
import { catalogExecutors } from "@/lib/admin/catalog";

// The one place approval executors are registered. Imported for its side effect by the MCP server
// (lib/mcp/server.ts), the approvals POST route and the approval page, so every module instance that
// can propose or approve a pending action has the same executors.
//
// Keys are the MCP tool names Claude calls, so admin_pending_actions.tool always matches the tool.
// The two settings executors are exported by lib/admin/catalog.ts under shorter keys and mapped here.

export const GATED_EXECUTORS: Record<string, Executor> = {
  lead_pass_to_partner: leadExecutors.lead_pass_to_partner,
  lead_return: leadExecutors.lead_return,
  member_create: memberExecutors.member_create,
  member_resend_invite: memberExecutors.member_resend_invite,
  member_disable: memberExecutors.member_disable,
  member_enable: memberExecutors.member_enable,
  member_set_cpp_program: memberExecutors.member_set_cpp_program,
  campaign_delete: campaignExecutors.campaign_delete,
  course_update: catalogExecutors.course_update,
  learner_enroll: catalogExecutors.learner_enroll,
  price_item_save: catalogExecutors.price_item_save,
  price_item_delete: catalogExecutors.price_item_delete,
  settings_set_notify_emails: catalogExecutors.settings_notify,
  settings_set_qt_pricing: catalogExecutors.settings_qt_pricing,
};

// Guarded per name: a second evaluation of this module (dev hot reload with the registry kept) must
// not throw on the duplicate registration.
for (const [tool, e] of Object.entries(GATED_EXECUTORS)) {
  if (!hasExecutor(tool)) registerExecutor(tool, e);
}
