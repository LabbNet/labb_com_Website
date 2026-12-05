import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetDb } from "./helpers";

// settings_get lists mail providers by name only. Only mailProviders() is replaced here: no provider
// variable is ever set, so the real sendMail still has nowhere to send.
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<typeof import("@/lib/mail")>()), mailProviders: () => ["SendGrid", "Google Workspace (SMTP)"] }));

const { getSettings } = await import("@/lib/admin/reads");

beforeEach(resetDb);

describe("getSettings", () => {
  it("names the configured providers and nothing else about them", async () => {
    const s = await getSettings();
    expect(s.mail_providers).toEqual(["SendGrid", "Google Workspace (SMTP)"]);
    expect(s.email_set_up).toBe(true);
    expect(Object.keys(s).sort()).toEqual(["email_set_up", "lead_notify_emails", "mail_providers", "quick_test_pricing"]);
    expect(JSON.stringify(s)).not.toMatch(/API_KEY|SMTP_PASS|SMTP_USER|SG\.[\w-]{10,}/);
  });
});
