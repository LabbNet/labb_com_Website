import { describe, expect, it } from "vitest";
import { hasExecutor } from "@/lib/pending";

// The approvals route is its own server entry, so its module graph must register every approval
// executor by itself (through lib/admin/executors), without the MCP server being loaded.
const GATED = [
  "lead_pass_to_partner",
  "lead_return",
  "member_create",
  "member_resend_invite",
  "member_disable",
  "member_enable",
  "member_set_cpp_program",
  "learner_enroll",
  "price_item_save",
  "price_item_delete",
  "settings_set_notify_emails",
  "settings_set_qt_pricing",
  "campaign_delete",
  "course_update",
];

describe("approval executors", () => {
  it("are all registered by importing the approvals route alone", async () => {
    for (const t of GATED) expect(hasExecutor(t), t).toBe(false);
    await import("@/app/api/admin/approvals/route");
    for (const t of GATED) expect(hasExecutor(t), t).toBe(true);
  });

  it("the registration module skips a tool already registered instead of throwing", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    // A fresh registry that already holds lead_return, as after a dev hot reload of the executors module.
    const pending = await import("@/lib/pending");
    const kept = { validate: async () => ({ ok: true as const, summary: "kept" }), run: async () => ({ ok: true as const, message: "kept" }) };
    pending.registerExecutor("lead_return", kept);
    const { GATED_EXECUTORS } = await import("@/lib/admin/executors");
    expect(Object.keys(GATED_EXECUTORS).sort()).toEqual([...GATED].sort());
    for (const t of GATED) expect(pending.hasExecutor(t), t).toBe(true);
  });
});
