import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The quote email and the "sent" lead event use the O4 wording on new-flow quotes (review item C2),
// and keep today's "Due at acceptance" wording everywhere else. Mail is faked as sent; nothing leaves.
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: vi.fn(async () => true) }));

import { sql } from "@/lib/db";
import { partnerFrom, sendMail } from "@/lib/mail";
import { NEW_FLOW_BILLING_NOTE } from "@/lib/leadToClient";
import { quoteEmailDraft, sendQuote, type QuoteItem } from "@/lib/salesQuotes";
import { makeAdmin, makeMember, makeQuote, resetDb } from "./helpers";

const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
let saved: Record<string, string | undefined> = {};
function flag(on: boolean) {
  for (const k of ENV_KEYS) delete process.env[k];
  if (!on) return;
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://freddy.example.test";
  process.env.FREDDY_ONBOARDING_SECRET = "o".repeat(40);
}
beforeEach(async () => {
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  flag(true);
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const ITEMS: Partial<QuoteItem>[] = [
  { name: "Reader", category: "readers", unit: "each", unit_cents: 49900, qty: 1, billing: "once" },
  { name: "Labb software", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly" },
];
const events = async (leadId: string) => (await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${leadId}`).map((e) => e.detail);

describe("quote email wording", () => {
  it("new-flow quote: the O4 note, never Due at acceptance", async () => {
    const { q, lead } = await makeQuote({ status: "draft" }, ITEMS);
    const d = (await quoteEmailDraft(String(q.id)))!;
    expect(d.message).toContain(NEW_FLOW_BILLING_NOTE);
    expect(d.message.toLowerCase()).not.toContain("due at acceptance");
    const admin = await makeAdmin();
    await sendQuote(String(q.id), { id: admin.id, name: admin.name });
    const ev = (await events(lead.id)).join("\n");
    expect(ev).toContain("approved and emailed");
    expect(ev.toLowerCase()).not.toContain("due at acceptance");
    expect(ev).toContain("nothing is charged today");
  });

  it("flag off: today's wording", async () => {
    flag(false);
    const { q, lead } = await makeQuote({ status: "draft" }, ITEMS);
    const d = (await quoteEmailDraft(String(q.id)))!;
    expect(d.message).toContain("Due at acceptance: $");
    expect(d.message).not.toContain(NEW_FLOW_BILLING_NOTE);
    const admin = await makeAdmin();
    await sendQuote(String(q.id), { id: admin.id, name: admin.name });
    expect((await events(lead.id)).join("\n")).toContain("(due at acceptance $");
  });

  it("a CPP member's card quote keeps today's wording with the flag on", async () => {
    const m = await makeMember();
    const { q } = await makeQuote({ status: "draft", member_id: m.id, kind: "employer" }, ITEMS);
    const d = (await quoteEmailDraft(String(q.id)))!;
    expect(d.message).toContain("Due at acceptance: $");
    expect(d.message).not.toContain(NEW_FLOW_BILLING_NOTE);
  });

  it("a CPP member's quote is sent as \"<their company> via Labb\", replies to the member", async () => {
    flag(false);
    const m = await makeMember();
    await sql()`update members set clinic = 'Acme Testing' where id = ${m.id}`;
    const { q } = await makeQuote({ status: "draft", member_id: m.id, rep_id: m.id, kind: "employer" }, ITEMS);
    vi.mocked(sendMail).mockClear();
    await sendQuote(String(q.id), { id: m.id, name: m.name });
    const opts = vi.mocked(sendMail).mock.calls[0][4]!;
    expect(opts.from).toBe("Acme Testing via Labb <info@mail.labb.com>");
    expect(opts.replyTo).toBe(m.email);
  });

  it("Labb's own quotes keep the default Labb sender", async () => {
    flag(false);
    const { q } = await makeQuote({ status: "draft" }, ITEMS);
    const admin = await makeAdmin();
    vi.mocked(sendMail).mockClear();
    await sendQuote(String(q.id), { id: admin.id, name: admin.name });
    expect(vi.mocked(sendMail).mock.calls[0][4]!.from).toBeUndefined();
  });
});

describe("partnerFrom", () => {
  it("strips characters that would break the From header", () => {
    expect(partnerFrom('Acme "Best" <Testing>')).toBe("Acme Best Testing via Labb <info@mail.labb.com>");
    expect(partnerFrom("  ")).toBeUndefined();
  });
});
