import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The scheduled handover sender: the ET due rule, the one-winner claim, resending the stored body,
// backoff, staff alerts and the outcome written to the quote. Fetch and mail are faked; nothing leaves.
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));
// repFor can be made to fail like a passing database error (connection reset) during the claim.
const rep = vi.hoisted(() => ({ fail: 0 }));
vi.mock("@/lib/salesQuotes", async (orig) => {
  const m = await orig<typeof import("@/lib/salesQuotes")>();
  return { ...m, repFor: async (q: Parameters<typeof m.repFor>[0]) => {
    if (rep.fail > 0) { rep.fail--; throw new Error("connection reset"); }
    return m.repFor(q);
  } };
});

import { sql } from "@/lib/db";
import { claimHandover, handoverAlertEmail, recordHandoverOutcome, runHandoverJobs } from "@/lib/handoverJobs";
import { AUTOPAY_CONSENT_TEXT } from "@/lib/leadToClient";
import type { LeadRow } from "@/lib/leads";
import type { QuoteItem, SalesQuote } from "@/lib/salesQuotes";
import { makeAdmin, makeQuote, resetDb } from "./helpers";

const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET", "ONBOARDING_EMAIL"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(async () => {
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://billing.example.test";
  process.env.FREDDY_ONBOARDING_SECRET = "o".repeat(40);
  process.env.ONBOARDING_EMAIL = "onboarding@example.test";
  mail.sendMail.mockClear();
  rep.fail = 0;
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const T0 = new Date("2027-01-04T05:05:00Z"); // 00:05 ET on the start date
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const ITEMS: Partial<QuoteItem>[] = [
  { name: "12 panel cup", sku: "RK-12", category: "rapid-kits", unit: "box", unit_cents: 450, qty: 4, billing: "once" },
  { name: "Labb software", sku: "SAAS", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly" },
];
async function scheduled(over: Partial<SalesQuote> = {}) {
  const [had] = await sql()<{ id: string }[]>`select id from members where email = 'rep@example.test'`;
  const rep = had ?? (await makeAdmin({ email: "rep@example.test" }));
  return makeQuote({
    status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z"), rep_id: rep.id,
    signed_at: new Date("2026-12-09T15:00:00Z"), signed_name: "Pat Tester", signed_ip: "203.0.113.5",
    billing: { email: "billing@example.test", phone: "(501) 555-0100", bill: { address1: "1 Main St", city: "Little Rock", state: "AR", zip: "72201" }, ship: null },
    stripe_customer: "cus_test1", stripe_payment_method: "pm_test1", consent_text: AUTOPAY_CONSENT_TEXT, consent_at: new Date("2026-12-09T15:00:00Z"),
    ...over,
  }, ITEMS);
}
const row = async (id: string) => (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`)[0];
const json = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const STARTED = { status: "started", client_id: 1234, order_id: 21950, subscription_id: 7 };
function fakeFetch(...answers: (() => Response)[]) {
  const f = vi.fn(async (_url: string, _init: RequestInit) => (answers.length > 1 ? answers.shift()! : answers[0])());
  return f;
}
const alerts = () => mail.sendMail.mock.calls.filter((c) => /setup/i.test(String(c[1])) && /fail|stopped/i.test(String(c[1])));

describe("due at signing (LC-32)", () => {
  const SIGNED = new Date("2026-12-20T15:00:00Z"); // two weeks before the start date
  it("scheduled_quote_with_future_start_is_due_now, and posts under quote-<id>", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(SIGNED, f as unknown as typeof fetch)).toBe(1);
    expect(f).toHaveBeenCalledTimes(1);
    expect(new Headers(f.mock.calls[0][1].headers).get("x-idempotency-key")).toBe(`quote-${q.id}`);
    expect((await row(q.id)).status).toBe("started");
  });
  it("body_keeps_future_start_date", async () => {
    const { q, lead } = await scheduled();
    const c = await claimHandover(q.id, SIGNED);
    expect(JSON.parse(c!.handover_body!).start_date).toBe("2027-01-04");
    expect((await row(q.id)).start_date).toEqual(new Date("2027-01-04T00:00:00Z"));
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).not.toContainEqual(expect.stringMatching(/start date moved/));
  });
  it("past_start_still_moves_to_today", async () => {
    const { q } = await scheduled({ start_date: new Date("2026-12-18T00:00:00Z") });
    const c = await claimHandover(q.id, SIGNED);
    expect(JSON.parse(c!.handover_body!).start_date).toBe("2026-12-20");
    expect((await row(q.id)).start_date).toEqual(new Date("2026-12-20T00:00:00Z"));
  });
});

describe("started", () => {
  it("records the client, marks the lead won and logs it", async () => {
    const { q, lead } = await scheduled();
    await runHandoverJobs(T0, fakeFetch(() => json(200, STARTED)) as unknown as typeof fetch);
    const r = await row(q.id);
    expect(r.status).toBe("started");
    expect(r.started_at).not.toBeNull();
    expect(r.handover_result).toEqual({ client_id: 1234, order_id: 21950, subscription_id: 7 });
    expect(r.handover_error).toBeNull();
    expect(r.handover_claimed_at).toBeNull();
    const [l] = await sql()<LeadRow[]>`select * from leads where id = ${lead.id}`;
    expect(l.status).toBe("won");
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringMatching(/^Client set up from quote Q-\d{4}-\d{4}/));
  });
  it("an existing client stays existing-client", async () => {
    const { q, lead } = await scheduled();
    await sql()`update leads set status = 'existing-client' where id = ${lead.id}`;
    await runHandoverJobs(T0, fakeFetch(() => json(200, STARTED)) as unknown as typeof fetch);
    expect((await row(q.id)).status).toBe("started");
    expect((await sql()<LeadRow[]>`select * from leads where id = ${lead.id}`)[0].status).toBe("existing-client");
  });
});

describe("claim", () => {
  it("two instances at once: exactly one wins", async () => {
    const { q } = await scheduled();
    const got = await Promise.all([claimHandover(q.id, T0), claimHandover(q.id, T0)]);
    expect(got.filter(Boolean)).toHaveLength(1);
  });
  it("a second claim within 15 minutes gets nothing; a stale claim can be taken again", async () => {
    const { q } = await scheduled();
    expect(await claimHandover(q.id, T0)).not.toBeNull();
    expect(await claimHandover(q.id, plus(T0, 14))).toBeNull();
    expect(await claimHandover(q.id, plus(T0, 16))).not.toBeNull();
  });
  it("stores the body on the first claim", async () => {
    const { q } = await scheduled();
    const c = await claimHandover(q.id, T0);
    expect(c?.handover_body).toBeTruthy();
    expect(JSON.parse(c!.handover_body!)).toMatchObject({ quote_id: Number(q.id), start_date: "2027-01-04" });
    expect((await row(q.id)).handover_body).toBe(c!.handover_body);
  });
});

describe("retry", () => {
  it("resends the stored body byte for byte, even after the quote changes", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(() => json(502, "<html>bad gateway</html>"));
    await runHandoverJobs(T0, f as unknown as typeof fetch);
    let r = await row(q.id);
    expect(r.status).toBe("handover_failed");
    expect(r.handover_attempts).toBe(1);
    // Backoff counts from when the answer is recorded (T0 plus the few ms the tick took), review R1.
    expect(Math.abs(new Date(r.handover_next_at!).getTime() - plus(T0, 5).getTime())).toBeLessThan(5_000);
    expect(r.handover_error).toMatchObject({ retryable: true });
    await sql()`update sales_quotes set start_date = '2027-02-01' where id = ${q.id}`;
    await sql()`update sales_quote_items set name = 'Renamed' where quote_id = ${q.id}`;
    expect(await runHandoverJobs(plus(T0, 4), f as unknown as typeof fetch)).toBe(0);
    expect(await runHandoverJobs(plus(T0, 6), f as unknown as typeof fetch)).toBe(1);
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[1][1].body).toBe(f.mock.calls[0][1].body);
    r = await row(q.id);
    expect(r.handover_attempts).toBe(2);
  });

  it("alerts twice over 7 failures, then stops retrying", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(() => json(502, "<html>"));
    let at = T0;
    for (let i = 1; i <= 7; i++) {
      expect(await runHandoverJobs(at, f as unknown as typeof fetch)).toBe(1);
      const r = await row(q.id);
      expect(r.handover_attempts).toBe(i);
      if (i < 7) at = new Date(r.handover_next_at!);
      else expect(r.handover_next_at).toBeNull();
      expect(alerts()).toHaveLength(i >= 7 ? 2 : i >= 3 ? 1 : 0);
    }
    expect(f).toHaveBeenCalledTimes(7);
    expect((await row(q.id)).handover_alerted_at).not.toBeNull();
    expect(await runHandoverJobs(plus(at, 60 * 24 * 30), f as unknown as typeof fetch)).toBe(0);
    const to = alerts()[0][0] as string[];
    expect(to).toEqual(expect.arrayContaining(["onboarding@example.test", "rep@example.test"]));
  });

  it("a non-retryable failure alerts once and is not retried", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(() => json(200, { status: "failed", step: "create_client", error: "email_taken", message: "Owner email is a screener", retryable: false }));
    await runHandoverJobs(T0, f as unknown as typeof fetch);
    const r = await row(q.id);
    expect(r.status).toBe("handover_failed");
    expect(r.handover_next_at).toBeNull();
    expect(r.handover_error).toEqual({ step: "create_client", error: "email_taken", message: "Owner email is a screener", retryable: false });
    expect(alerts()).toHaveLength(1);
    expect(await runHandoverJobs(plus(T0, 60 * 24), f as unknown as typeof fetch)).toBe(0);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("ignored quotes", () => {
  it("never posts a checkout-flow quote or a signed quote whose card isn't saved", async () => {
    await scheduled({ status: "signed", flow: "checkout" });
    await scheduled({ status: "signed" });
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(T0, f as unknown as typeof fetch)).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
  it("does nothing when the billing link isn't configured", async () => {
    await scheduled();
    delete process.env.FREDDY_ONBOARDING_SECRET;
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(T0, f as unknown as typeof fetch)).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("recordHandoverOutcome", () => {
  it("always clears the claim", async () => {
    const { q } = await scheduled();
    await claimHandover(q.id, T0);
    await recordHandoverOutcome(q.id, { kind: "failed", retryable: true, step: null, error: "network", message: "down" }, T0);
    expect((await row(q.id)).handover_claimed_at).toBeNull();
  });
});

describe("alert copy", () => {
  it("never says Freddy, links to the admin quote and names the step and error", async () => {
    const { q, lead } = await scheduled();
    const m = handoverAlertEmail(q, lead, { kind: "failed", retryable: true, step: "qb_customer", error: "quickbooks", message: "Freddy: QuickBooks down" }, false);
    for (const part of [m.subject, m.html, m.text]) expect(part).not.toMatch(/freddy/i);
    expect(m.text).toContain("the billing system: QuickBooks down");
    expect(m.text).toContain("qb_customer");
    expect(m.text).toContain("quickbooks");
    expect(m.text).toContain(`/admin/sales-quotes/${q.id}`);
    const done = handoverAlertEmail(q, lead, { kind: "failed", retryable: true, step: null, error: "network", message: "x" }, true);
    expect(done.subject).toMatch(/stopped/i);
  });
});

describe("per-quote time (review R1)", () => {
  it("claims and backs off each quote at its own time, not the tick's start", async () => {
    const a = await scheduled();
    const b = await scheduled();
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const claimedAt: Date[] = [];
    // Each post takes 20 minutes and fails with a retryable 502.
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const id = String(JSON.parse(String(init.body)).quote_id);
      claimedAt.push(new Date((await row(id)).handover_claimed_at!));
      offset += 20 * 60_000;
      return json(502, "<html>");
    });
    try {
      expect(await runHandoverJobs(T0, f as unknown as typeof fetch)).toBe(2);
    } finally {
      spy.mockRestore();
    }
    const close = (d: Date, want: Date) => expect(Math.abs(d.getTime() - want.getTime())).toBeLessThan(5_000);
    close(claimedAt[0], T0);
    close(claimedAt[1], plus(T0, 20));
    close(new Date((await row(a.q.id)).handover_next_at!), plus(T0, 25));
    close(new Date((await row(b.q.id)).handover_next_at!), plus(T0, 45));
  });

  it("a failure recorded after the quote started leaves it started", async () => {
    const { q } = await scheduled();
    await runHandoverJobs(T0, fakeFetch(() => json(200, STARTED)) as unknown as typeof fetch);
    await recordHandoverOutcome(q.id, { kind: "failed", retryable: true, step: null, error: "in_progress", message: "running" }, plus(T0, 1));
    const r = await row(q.id);
    expect(r.status).toBe("started");
    expect(r.handover_attempts).toBe(0);
    expect(r.handover_error).toBeNull();
    expect(alerts()).toHaveLength(0);
  });
});

describe("claim errors (review R2)", () => {
  it("a quote whose body can't be built fails once, not retryable, with one alert, even with two instances", async () => {
    const { q } = await scheduled({ billing: null });
    const f = fakeFetch(() => json(200, STARTED));
    await Promise.all([runHandoverJobs(T0, f as unknown as typeof fetch), runHandoverJobs(T0, f as unknown as typeof fetch)]);
    const r = await row(q.id);
    expect(r.status).toBe("handover_failed");
    expect(r.handover_attempts).toBe(1);
    expect(r.handover_next_at).toBeNull();
    expect(r.handover_claimed_at).toBeNull();
    expect(r.handover_error).toMatchObject({ error: "invalid_quote", retryable: false });
    expect(alerts()).toHaveLength(1);
    expect(f).not.toHaveBeenCalled();
  });

  it("a passing database error during the claim leaves the quote scheduled for the next tick", async () => {
    const { q } = await scheduled();
    rep.fail = 1;
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(T0, f as unknown as typeof fetch)).toBe(0);
    let r = await row(q.id);
    expect(r.status).toBe("scheduled");
    expect(r.handover_attempts).toBe(0);
    expect(r.handover_claimed_at).toBeNull();
    expect(r.handover_body).toBeNull();
    expect(alerts()).toHaveLength(0);
    expect(await runHandoverJobs(plus(T0, 1), f as unknown as typeof fetch)).toBe(1);
    r = await row(q.id);
    expect(r.status).toBe("started");
  });
});

describe("past start date backstop (review R3)", () => {
  it("a scheduled quote whose start date has passed is sent with today's date", async () => {
    const { q, lead } = await scheduled({ start_date: new Date("2027-01-01T00:00:00Z") });
    const c = await claimHandover(q.id, T0);
    expect(JSON.parse(c!.handover_body!).start_date).toBe("2027-01-04");
    // The stored date moves with the body, so the quote, admin and the billing system agree (review LC-5 #1).
    expect((await row(q.id)).start_date).toEqual(new Date("2027-01-04T00:00:00Z"));
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringMatching(/start date moved from 2027-01-01 to 2027-01-04/));
  });
  it("a quote sent on its own start date keeps its date and logs no move", async () => {
    const { q, lead } = await scheduled();
    await claimHandover(q.id, T0);
    expect((await row(q.id)).start_date).toEqual(new Date("2027-01-04T00:00:00Z"));
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).not.toContainEqual(expect.stringMatching(/start date moved/));
  });
});

describe("overdue scheduled quotes (review LC-5 #2)", () => {
  const DAY2 = new Date("2027-01-05T05:05:00Z"); // 00:05 ET the day after the start date
  const overdue = () => mail.sendMail.mock.calls.filter((c) => /overdue/i.test(String(c[1])));
  it("a claim error that never clears alerts staff once, a day after the start date", async () => {
    const { q } = await scheduled();
    rep.fail = 1000;
    const f = fakeFetch(() => json(200, STARTED));
    await runHandoverJobs(T0, f as unknown as typeof fetch);
    expect(overdue()).toHaveLength(0); // the start date itself: not overdue yet
    await Promise.all([runHandoverJobs(DAY2, f as unknown as typeof fetch), runHandoverJobs(DAY2, f as unknown as typeof fetch)]);
    await runHandoverJobs(plus(DAY2, 60 * 24), f as unknown as typeof fetch);
    expect(overdue()).toHaveLength(1);
    expect(overdue()[0][0]).toContain("onboarding@example.test");
    for (const part of [overdue()[0][1], overdue()[0][2], overdue()[0][3]]) expect(String(part)).not.toMatch(/freddy/i);
    const r = await row(q.id);
    expect(r.status).toBe("scheduled");
    expect(r.handover_alerted_at).not.toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("alerts the rep and onboarding when the billing link isn't configured", async () => {
    await scheduled();
    delete process.env.FREDDY_ONBOARDING_SECRET;
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(DAY2, f as unknown as typeof fetch)).toBe(0);
    expect(overdue()).toHaveLength(1);
    expect(overdue()[0][0]).toEqual(expect.arrayContaining(["onboarding@example.test", "rep@example.test"]));
    expect(f).not.toHaveBeenCalled();
  });
  it("a quote the sender missed but sends the next day is not called overdue", async () => {
    const { q } = await scheduled();
    const f = fakeFetch(() => json(200, STARTED));
    expect(await runHandoverJobs(DAY2, f as unknown as typeof fetch)).toBe(1);
    expect((await row(q.id)).status).toBe("started");
    expect(overdue()).toHaveLength(0);
  });
  it("overdue_alert_only_for_unsent_quotes_past_start", async () => {
    // Due at signing but stuck (claim errors every tick): no overdue alert until the day after its start date.
    const { q } = await scheduled({ start_date: new Date("2027-01-10T00:00:00Z") });
    await scheduled({ status: "started", start_date: new Date("2027-01-01T00:00:00Z") });
    rep.fail = 1000;
    const f = fakeFetch(() => json(200, STARTED));
    await runHandoverJobs(new Date("2026-12-20T15:00:00Z"), f as unknown as typeof fetch);
    await runHandoverJobs(DAY2, f as unknown as typeof fetch);
    await runHandoverJobs(new Date("2027-01-10T15:00:00Z"), f as unknown as typeof fetch);
    expect(overdue()).toHaveLength(0);
    await runHandoverJobs(new Date("2027-01-11T05:05:00Z"), f as unknown as typeof fetch);
    expect(overdue()).toHaveLength(1);
    expect(String(overdue()[0][1])).toContain("(Q-");
    expect((await row(q.id)).status).toBe("scheduled");
  });
  it("leaves failed, started and checkout quotes alone", async () => {
    await scheduled({ status: "handover_failed", handover_next_at: new Date("2027-02-01T00:00:00Z") });
    await scheduled({ status: "started" });
    await scheduled({ status: "signed", flow: "checkout" });
    await runHandoverJobs(DAY2, fakeFetch(() => json(200, STARTED)) as unknown as typeof fetch);
    expect(overdue()).toHaveLength(0);
  });
});
