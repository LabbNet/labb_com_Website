import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Signing a quote on labb.com: the lead-to-client branch (start date, autopay consent, card step) and
// today's checkout branch. Stripe, Checkout and the card step are faked; no mail provider is set.
const scope = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({
    get: (n: string) => (scope.cookies.has(n) ? { name: n, value: scope.cookies.get(n)! } : undefined),
    has: (n: string) => scope.cookies.has(n),
    set: (n: string, v: string) => void scope.cookies.set(n, v),
    delete: (n: string) => void scope.cookies.delete(n),
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("@/lib/commerce", async (orig) => ({ ...(await orig<object>()), stripe: () => { throw new Error("no Stripe in tests"); }, stripeEnabled: true }));
const fakes = vi.hoisted(() => ({ startCardSetup: vi.fn(), markPaid: vi.fn(), quoteCheckout: vi.fn() }));
vi.mock("@/lib/leadToClientCard", async (orig) => ({ ...(await orig<object>()), startCardSetup: fakes.startCardSetup }));
vi.mock("@/lib/salesQuotes", async (orig) => ({ ...(await orig<object>()), markPaid: fakes.markPaid, quoteCheckout: fakes.quoteCheckout }));
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { sql } from "@/lib/db";
import { mailProviders } from "@/lib/mail";
import { AUTOPAY_CONSENT_TEXT, NEW_FLOW_BILLING_NOTE, addDays, newFlowCopy, todayEt } from "@/lib/leadToClient";
import { scheduledEmail, startDateLink } from "@/lib/handoverJobs";
import { onScheduled } from "@/lib/leadToClientCard";
import { DEFAULT_TEMPLATE, quoteUrl, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";
import type { LeadRow } from "@/lib/leads";
import { POST } from "@/app/api/quote/route";
import { GET as PRINT } from "@/app/quote/[token]/print/route";
import QuotePage from "@/app/quote/[token]/page";
import { renderToStaticMarkup } from "react-dom/server";
import { buildHandoverBody, hasFirstShipment } from "@/lib/handover";
import { getQuote, getQuoteByToken, leadCanEdit, setQuantities } from "@/lib/salesQuotes";
import { makeMember, makeQuote, resetDb } from "./helpers";

const SITE = "https://labb.test";
const IP = "203.0.113.5";
const CHECKOUT = "https://checkout.stripe.test/s";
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
  expect(mailProviders()).toEqual([]);
  await resetDb();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  flag(true);
  vi.clearAllMocks();
  fakes.startCardSetup.mockResolvedValue(CHECKOUT);
  fakes.quoteCheckout.mockResolvedValue("https://checkout.stripe.test/pay");
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": IP, "user-agent": "TestBrowser/1.0" });
  scope.cookies = new Map();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const signForm = (token: string, over: Record<string, string | null> = {}) => {
  const base: Record<string, string | null> = {
    token, action: "accept", name: "Pat Tester", title: "Owner", agree: "1", esign: "1",
    b_email: "billing@example.test", b_phone: "(501) 555-0100", b_address1: "1 Main St", b_city: "Little Rock", b_state: "AR", b_zip: "72201",
    start_date: todayEt(), autopay: "1", ...over,
  };
  return Object.fromEntries(Object.entries(base).filter(([, v]) => v !== null)) as Record<string, string>;
};

async function post(body: Record<string, string>) {
  const res = await POST(
    new Request(`${SITE}/api/quote`, {
      method: "POST",
      headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": IP },
      body: new URLSearchParams(body).toString(),
    }),
  );
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.origin === SITE ? loc.pathname + loc.search + loc.hash : loc.href;
}
const row = async (id: string) => (await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`)[0];

const ITEMS: Partial<QuoteItem>[] = [
  { name: "Reader", category: "readers", unit: "each", unit_cents: 49900, qty: 1, billing: "once" },
  { name: "Labb software", category: "saas", unit: "location", unit_cents: 9900, qty: 2, billing: "monthly" },
];
const sentQuote = (over: Partial<SalesQuote> = {}, items = ITEMS) => makeQuote({ status: "sent", ...over }, items);

describe("accept, lead-to-client", () => {
  it("records the start date and consent, stays signed and goes to the card step", async () => {
    const { q } = await sentQuote();
    expect(await post(signForm(q.token))).toBe(CHECKOUT);
    const r = await row(q.id);
    expect(r.status).toBe("signed");
    expect(r.flow).toBe("lead-to-client");
    expect(r.start_date && r.start_date.toISOString().slice(0, 10)).toBe(todayEt());
    expect(r.consent_text).toBe(AUTOPAY_CONSENT_TEXT);
    expect(r.consent_at).not.toBeNull();
    expect(r.signed_ip).toBe(IP);
    expect(r.paid_at).toBeNull();
    expect(fakes.markPaid).not.toHaveBeenCalled();
    expect(fakes.quoteCheckout).not.toHaveBeenCalled();
    expect(fakes.startCardSetup).toHaveBeenCalledTimes(1);
    expect(fakes.startCardSetup.mock.calls[0][0].billing.email).toBe("billing@example.test");
  });

  it("never marks paid when nothing is due today", async () => {
    const { q } = await sentQuote({}, [{ name: "DOT lab test", category: "lab-mro", unit: "test", unit_cents: 3500, qty: 0, billing: "invoiced" }]);
    expect(await post(signForm(q.token))).toBe(CHECKOUT);
    const r = await row(q.id);
    expect(r.status).toBe("signed");
    expect(r.flow).toBe("lead-to-client");
    expect(fakes.markPaid).not.toHaveBeenCalled();
  });

  it("rejects yesterday (ET) and dates past 90 days", async () => {
    for (const d of [addDays(todayEt(), -1), addDays(todayEt(), 91), "2027-02-30", ""]) {
      const { q } = await sentQuote();
      expect(await post(signForm(q.token, { start_date: d }))).toBe(`/quote/${q.token}?open=1&e=start#accept`);
      expect((await row(q.id)).status).toBe("sent");
    }
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });

  it("requires the autopay consent box", async () => {
    const { q } = await sentQuote();
    expect(await post(signForm(q.token, { autopay: null }))).toBe(`/quote/${q.token}?open=1&e=consent#accept`);
    expect((await row(q.id)).status).toBe("sent");
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });

  it("sends a signed quote back to its card step when the card step fails to start", async () => {
    fakes.startCardSetup.mockRejectedValue(new Error("stripe down"));
    const { q } = await sentQuote();
    expect(await post(signForm(q.token))).toBe(`/quote/${q.token}?signed=1&e=card`);
    expect((await row(q.id)).status).toBe("signed");
  });
});

describe("accept, today's checkout flow", () => {
  it("flag off: labb-card goes to Checkout with flow=checkout", async () => {
    flag(false);
    const { q } = await sentQuote();
    expect(await post(signForm(q.token, { start_date: null, autopay: null }))).toBe("https://checkout.stripe.test/pay");
    const r = await row(q.id);
    expect(r.flow).toBe("checkout");
    expect(r.start_date).toBeNull();
    expect(r.consent_text).toBeNull();
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });

  it("labb-invoice keeps today's flow even with the flag on", async () => {
    const { q } = await sentQuote({ payment_mode: "labb-invoice" });
    expect(await post(signForm(q.token, { start_date: null, autopay: null }))).toBe(`/quote/${q.token}?signed=1`);
    const r = await row(q.id);
    expect(r.status).toBe("signed");
    expect(r.flow).toBe("checkout");
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });

  it("a CPP member's labb-card quote keeps today's flow even with the flag on", async () => {
    const m = await makeMember();
    const { q } = await sentQuote({ member_id: m.id, kind: "employer" });
    expect(await post(signForm(q.token, { start_date: null, autopay: null }))).toBe("https://checkout.stripe.test/pay");
    expect((await row(q.id)).flow).toBe("checkout");
    expect(fakes.quoteCheckout).toHaveBeenCalledTimes(1);
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });
});

describe("action=card", () => {
  it("restarts the card step for a signed lead-to-client quote", async () => {
    const { q } = await sentQuote({ status: "signed", flow: "lead-to-client" });
    expect(await post({ token: q.token, action: "card" })).toBe(CHECKOUT);
  });
  it("moves a start date that has passed to today (ET) and logs it", async () => {
    const past = addDays(todayEt(), -6);
    const { q, lead } = await sentQuote({ status: "signed", flow: "lead-to-client", start_date: new Date(`${past}T00:00:00Z`) });
    expect(await post({ token: q.token, action: "card" })).toBe(CHECKOUT);
    expect((await row(q.id)).start_date!.toISOString().slice(0, 10)).toBe(todayEt());
    expect(fakes.startCardSetup.mock.calls[0][0].start_date.toISOString().slice(0, 10)).toBe(todayEt());
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringMatching(new RegExp(`start date moved from ${past} to ${todayEt()}`)));
  });
  it("keeps a start date of today or later", async () => {
    const later = addDays(todayEt(), 3);
    const { q, lead } = await sentQuote({ status: "signed", flow: "lead-to-client", start_date: new Date(`${later}T00:00:00Z`) });
    expect(await post({ token: q.token, action: "card" })).toBe(CHECKOUT);
    expect((await row(q.id)).start_date!.toISOString().slice(0, 10)).toBe(later);
    expect(await sql()`select 1 from lead_events where lead_id = ${lead.id}`).toHaveLength(0);
  });
  it("does nothing for a scheduled or a checkout-flow quote", async () => {
    const a = await sentQuote({ status: "scheduled", flow: "lead-to-client" });
    expect(await post({ token: a.q.token, action: "card" })).toBe(`/quote/${a.q.token}?open=1`);
    const b = await sentQuote({ status: "signed", flow: "checkout" });
    expect(await post({ token: b.q.token, action: "card" })).toBe(`/quote/${b.q.token}?open=1`);
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });
});

describe("scheduledEmail", () => {
  const scheduledQuote = (over: Partial<SalesQuote> = {}, items = ITEMS) =>
    sentQuote({ status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z"), saas_term: "quarterly", ...over }, items);
  it("names the start date, says nothing was charged and links to change the date", async () => {
    const { q, lead, items } = await scheduledQuote();
    const m = scheduledEmail(q, lead, items, new Date("2026-12-09T15:00:00Z"));
    for (const part of [m.text, m.html]) {
      expect(part).toContain("January 4, 2027");
      expect(part).toContain("Nothing was charged");
      expect(part).toContain(startDateLink(q.token));
      expect(part).toContain("billed quarterly");
    }
    expect(m.subject).toContain("January 4, 2027");
    expect(startDateLink(q.token)).toBe(`${quoteUrl(q.token)}?start=1#start`);
    // The lead can't move the date on the start day itself (review R4).
    expect(m.text).toContain("until the day before January 4, 2027");
  });

  it("offers no change link when the start date is today", async () => {
    const { q, lead, items } = await sentQuote({ status: "scheduled", flow: "lead-to-client", start_date: new Date(`${todayEt()}T00:00:00Z`) });
    const m = scheduledEmail(q, lead, items);
    for (const part of [m.text, m.html]) expect(part).not.toContain(startDateLink(q.token));
  });

  it("scheduled_email_wording_with_and_without_products", async () => {
    const withKit = await scheduledQuote();
    const a = scheduledEmail(withKit.q, withKit.lead, withKit.items, new Date("2026-12-09T15:00:00Z"));
    // Sent when the card is saved, before the handover is confirmed: the account is still being set up (review N1).
    expect(a.text).toContain("We're setting up your account now. It'll be ready in a few minutes. Billing starts on January 4, 2027.");
    expect(a.text).not.toContain("ready now");
    expect(a.subject).not.toContain("is ready");
    for (const part of [a.text, a.html]) {
      expect(part).toContain("setting up your account now");
      expect(part).toContain("Your first shipment goes out on January 4, 2027.");
      expect(part).not.toMatch(/freddy/i);
    }
    const subOnly = await scheduledQuote({}, [ITEMS[1], { name: "Reader", category: "readers", unit: "each", unit_cents: 49900, qty: 1, billing: "once", excluded: true }]);
    const b = scheduledEmail({ ...subOnly.q, status: "started" }, subOnly.lead, subOnly.items, new Date("2026-12-09T15:00:00Z"));
    expect(b.subject).toContain("Your Labb account is ready");
    for (const part of [b.text, b.html]) {
      expect(part).toContain("Your account is ready now. Billing starts on January 4, 2027.");
      expect(part).not.toContain("first shipment");
      expect(part).toContain("first order");
      expect(part).not.toContain("when it ships");
    }
  });

  // Review W3: the first-order sentence only when there is (or will be) a first order; remaining setup and
  // service fees are said to come with the first invoice.
  it("SaaS plus a setup fee (no products, nothing left off): no first order, the fee comes with the first invoice", async () => {
    const setup: Partial<QuoteItem> = { name: "Setup and training", category: "services", unit: "each", unit_cents: 50000, qty: 1, adjustable: false, billing: "once" };
    const { q, lead, items } = await scheduledQuote({}, [ITEMS[1], setup]);
    const m = scheduledEmail(q, lead, items, new Date("2026-12-09T15:00:00Z"));
    for (const part of [m.text, m.html]) {
      expect(part).not.toContain("first order");
      expect(part).not.toContain("first shipment");
      expect(part).toContain("Setup and service fees are billed with your first invoice.");
    }
  });

  it("products and a setup fee: the shipment paragraph also names the setup fee", async () => {
    const setup: Partial<QuoteItem> = { name: "Setup and training", category: "services", unit: "each", unit_cents: 50000, qty: 1, adjustable: false, billing: "once" };
    const { q, lead, items } = await scheduledQuote({}, [...ITEMS, setup]);
    const m = scheduledEmail(q, lead, items, new Date("2026-12-09T15:00:00Z"));
    expect(m.text).toContain("Your first shipment goes out on January 4, 2027.");
    expect(m.text).toContain("equipment and shipping when it ships");
    expect(m.text).toContain("Setup and service fees are billed with your first invoice.");
    const plain = scheduledEmail(q, lead, items.filter((i) => i.name !== "Setup and training"), new Date("2026-12-09T15:00:00Z"));
    expect(plain.text).not.toContain("Setup and service fees");
  });

  it("subscription only with an included product that still ships says the rep's items stay on the order", async () => {
    const { q, lead, items } = await scheduledQuote({}, [
      ITEMS[1],
      { ...ITEMS[0], unit_cents: 0, adjustable: false },
      { name: "12 panel cup", category: "rapid-kits", unit: "box", unit_cents: 450, qty: 4, billing: "once", excluded: true },
    ]);
    const m = scheduledEmail(q, lead, items, new Date("2026-12-09T15:00:00Z"));
    for (const part of [m.text, m.html]) {
      expect(part).toContain("Your first shipment goes out on January 4, 2027.");
      expect(part).toContain("Items your Labb rep set on the quote stay on your order.");
    }
  });
});

describe("subscription only (LC-32)", () => {
  const KIT_ITEMS: Partial<QuoteItem>[] = [
    { name: "12 panel cup", category: "rapid-kits", unit: "box", unit_cents: 450, qty: 4, min_qty: 2, billing: "once" },
    ...ITEMS,
  ];
  const items = async (id: string) => sql()<QuoteItem[]>`select * from sales_quote_items where quote_id = ${id} order by sort, id`;

  it("subscription_only_excludes_one_time_items", async () => {
    const { q, lead } = await sentQuote({}, KIT_ITEMS);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const r = await row(q.id);
    expect(r.status).toBe("signed");
    expect(r.signed_hash).toBeTruthy();
    const after = await items(q.id);
    expect(after.filter((i) => i.billing === "once").every((i) => i.excluded)).toBe(true);
    expect(after.filter((i) => i.billing === "monthly").every((i) => !i.excluded)).toBe(true);
    // The card step gets the quote as accepted.
    expect(fakes.startCardSetup).toHaveBeenCalledTimes(1);
    const ev = await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringMatching(/subscription only/i));
    // Review W1: nothing on this quote was fixed by the rep, so the event doesn't say fixed items were kept.
    expect(ev.map((e) => e.detail).join("\n")).not.toContain("items the rep fixed");
    const repMail = mail.sendMail.mock.calls.find((c) => String(c[1]).includes("signed"));
    expect(String(repMail?.[3])).not.toContain("items you fixed");
  });

  it("subscription_only_with_no_monthly_items_refused", async () => {
    const { q } = await sentQuote({}, [ITEMS[0], { name: "DOT lab test", category: "lab-mro", unit: "test", unit_cents: 3500, qty: 0, billing: "invoiced" }]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(`/quote/${q.token}?open=1&e=subonly#accept`);
    const r = await row(q.id);
    expect(r.status).toBe("sent");
    expect(r.signed_at).toBeNull();
    expect((await items(q.id)).some((i) => i.excluded)).toBe(false);
    expect(fakes.startCardSetup).not.toHaveBeenCalled();
  });

  it("without the choice every item is kept", async () => {
    const { q } = await sentQuote({}, KIT_ITEMS);
    expect(await post(signForm(q.token))).toBe(CHECKOUT);
    expect((await items(q.id)).some((i) => i.excluded)).toBe(false);
  });

  it("pdf_and_handover_show_only_accepted_items", async () => {
    const { q, lead } = await sentQuote({}, KIT_ITEMS);
    await post(signForm(q.token, { subscription_only: "1" }));
    // The onboarding sheet (PDF), the print page and the quote page read getQuoteByToken's items.
    const shown = await getQuoteByToken(q.token);
    expect(shown!.items.map((i) => i.name)).toEqual(["Labb software"]);
    const all = await getQuote(String(q.id));
    const body = buildHandoverBody({ ...all!.q, start_date: new Date(`${todayEt()}T00:00:00Z`) }, all!.items, lead as LeadRow, "rep@example.test");
    expect(body.lines.map((l) => l.name)).toEqual(["Labb software"]);
    await sql()`update sales_quotes set status = 'scheduled' where id = ${q.id}`;
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({}) }));
    expect(html).not.toContain("12 panel cup");
    expect(html).not.toContain("Reader");
    expect(html).toContain("Labb software");
    expect(html).toContain("We&#x27;re setting up your account now. It&#x27;ll be ready in a few minutes.");
    expect(html).not.toContain("ready now");
    expect(html).not.toContain("first shipment");
  });

  // Owner ruling 2026-12-13 ("keep the published labb.com main decisions"): subscription only removes exactly what
  // the lead could already change on main (leadCanEdit: priced one-time items), whatever their category, minimum or
  // adjustable flag. Unpriced (included), monthly and invoiced lines stay.
  const SERVICE: Partial<QuoteItem> = { name: "Setup and training", category: "services", unit: "each", unit_cents: 50000, qty: 1, adjustable: false, billing: "once" };
  const INCLUDED_READER: Partial<QuoteItem> = { ...ITEMS[0], name: "Included reader", unit_cents: 0, adjustable: false };
  const LAB: Partial<QuoteItem> = { name: "DOT lab test", category: "lab-mro", unit: "test", unit_cents: 3500, qty: 0, billing: "invoiced" };
  it("subscription only removes a priced setup fee and a reader; nothing priced and one-time is kept", async () => {
    const { q, lead } = await sentQuote({}, [ITEMS[1], SERVICE, ITEMS[0]]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const after = await items(q.id);
    expect(after.find((i) => i.name === "Setup and training")!.excluded).toBe(true);
    expect(after.find((i) => i.name === "Reader")!.excluded).toBe(true);
    expect(after.find((i) => i.name === "Labb software")!.excluded).toBe(false);
    const all = await getQuote(String(q.id));
    const body = buildHandoverBody({ ...all!.q, start_date: new Date(`${todayEt()}T00:00:00Z`) }, all!.items, lead as LeadRow, "rep@example.test");
    expect(body.lines.map((l) => l.name)).toEqual(["Labb software"]);
    expect(hasFirstShipment(all!.items)).toBe(false);
    const ev = (await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`).map((e) => e.detail);
    expect(ev).toContainEqual(expect.stringMatching(/2 items left off; Labb sets up the first order/));
    // No priced one-time line is ever kept, so nothing says fixed items or fees were kept.
    expect(ev.join("\n")).not.toContain("fixed");
    const repMail = mail.sendMail.mock.calls.find((c) => String(c[1]).includes("signed"));
    expect(String(repMail?.[3])).not.toContain("fixed");
    expect(String(repMail?.[3])).not.toContain("kept");
  });

  it("removes a priced line whatever its adjustable flag (adjustable is not part of the rule)", async () => {
    const { q } = await sentQuote({}, [ITEMS[1], { ...ITEMS[0], adjustable: false }, { ...SERVICE, name: "Onsite visit", adjustable: true }]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const after = await items(q.id);
    expect(after.find((i) => i.name === "Reader")!.excluded).toBe(true);
    expect(after.find((i) => i.name === "Onsite visit")!.excluded).toBe(true);
  });

  it("keeps unpriced included lines and invoiced lines; an included product still ships", async () => {
    const included = { ...SERVICE, name: "Included training", unit_cents: 0 };
    const { q } = await sentQuote({}, [ITEMS[1], INCLUDED_READER, included, LAB, KIT_ITEMS[0]]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const after = await items(q.id);
    expect(after.find((i) => i.name === "Included reader")!.excluded).toBe(false);
    expect(after.find((i) => i.name === "Included training")!.excluded).toBe(false);
    expect(after.find((i) => i.name === "DOT lab test")!.excluded).toBe(false);
    expect(after.find((i) => i.name === "12 panel cup")!.excluded).toBe(true);
    expect(hasFirstShipment((await getQuote(String(q.id)))!.items)).toBe(true);
    // Review W2: the rep is told plainly that what they set stays on the order and ships.
    const repMail = mail.sendMail.mock.calls.find((c) => String(c[1]).includes("signed"));
    expect(String(repMail?.[3])).toContain("Items you set on the quote stay on their order and ship on the start date.");
    expect(String(repMail?.[3])).toContain("Set up the rest of their first order with them.");
  });

  it("SaaS and a priced setup fee as subscription only: the fee is left off and no first order is mentioned", async () => {
    const { q, lead } = await sentQuote({}, [ITEMS[1], SERVICE]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const all = (await getQuote(String(q.id)))!;
    expect(all.items.find((i) => i.name === "Setup and training")!.excluded).toBe(true);
    const ev = (await sql()<{ detail: string }[]>`select detail from lead_events where lead_id = ${lead.id}`).map((e) => e.detail);
    expect(ev).toContainEqual(expect.stringMatching(/subscription only: 1 item left off/));
    expect(ev.join("\n")).not.toContain("first order");
    const repMail = mail.sendMail.mock.calls.find((c) => String(c[1]).includes("signed"));
    expect(String(repMail?.[3])).toContain("subscription only");
    expect(String(repMail?.[3])).not.toContain("first order");
    const m = scheduledEmail({ ...all.q, status: "scheduled", start_date: new Date("2027-01-04T00:00:00Z") }, lead, all.items, new Date("2026-12-09T15:00:00Z"));
    for (const part of [m.text, m.html]) {
      expect(part).not.toContain("first order");
      expect(part).not.toContain("Setup and service fees");
    }
  });

  it("removes a reader even with a minimum of 2", async () => {
    const { q } = await sentQuote({}, [ITEMS[1], { ...ITEMS[0], qty: 2, min_qty: 2 }]);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    expect((await items(q.id)).find((i) => i.name === "Reader")!.excluded).toBe(true);
  });

  it("the box says the rep's items stay when an included product is on the quote (review W2)", async () => {
    const { q } = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, [ITEMS[1], INCLUDED_READER, KIT_ITEMS[0]]);
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ open: "1" }) }));
    expect(html).toContain("Subscription only. Items your Labb rep set on the quote stay on your order. Labb will set up the rest of my first order with me.");
  });

  it("hides the box when the quote has no priced one-time item", async () => {
    const { q } = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, [ITEMS[1], INCLUDED_READER, LAB]);
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ open: "1" }) }));
    expect(html).not.toContain('name="subscription_only"');
  });

  it("the lead's quantity changes are main's: every priced one-time line, whatever its adjustable flag", async () => {
    const { q, items: its } = await sentQuote({}, [ITEMS[1], { ...ITEMS[0], adjustable: false }, KIT_ITEMS[0], INCLUDED_READER, { ...LAB, qty: 3 }]);
    const id = (n: string) => String(its.find((i) => i.name === n)!.id);
    const fixed = its.find((i) => i.name === "Reader")!;
    expect(leadCanEdit(fixed)).toBe(true);
    expect(leadCanEdit(its.find((i) => i.name === "Included reader")!)).toBe(false);
    expect(leadCanEdit(its.find((i) => i.name === "DOT lab test")!)).toBe(false);
    expect(leadCanEdit(its.find((i) => i.name === "Labb software")!)).toBe(false);
    await setQuantities(q, its, { [id("Reader")]: 3, [id("12 panel cup")]: 1, [id("Included reader")]: 5, [id("DOT lab test")]: 9, [id("Labb software")]: 7 });
    const after = await items(q.id);
    expect(after.find((i) => i.name === "Reader")!.qty).toBe(3);
    // Never below the minimum (2).
    expect(after.find((i) => i.name === "12 panel cup")!.qty).toBe(2);
    expect(after.find((i) => i.name === "Included reader")!.qty).toBe(1);
    expect(after.find((i) => i.name === "DOT lab test")!.qty).toBe(3);
    expect(after.find((i) => i.name === "Labb software")!.qty).toBe(2);
  });

  it("SaaS and a priced setup fee: no shipment line; the box is offered (it would leave the fee off)", async () => {
    const { q, lead, items: its } = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, [ITEMS[1], SERVICE]);
    expect(hasFirstShipment(its)).toBe(false);
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ open: "1" }) }));
    expect(html).toContain('name="subscription_only"');
    // Only a fee would be left off: nothing to ship, so no first order is promised.
    expect(html).toContain("Subscription only. Leave the one-time items off.");
    expect(html).not.toContain("first order");
    const m = scheduledEmail({ ...q, status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z") }, lead, its, new Date("2026-12-09T15:00:00Z"));
    expect(m.text).not.toContain("first shipment");
    // Products with a quantity are a first shipment; a reader at 0 is not.
    expect(hasFirstShipment([...its, { ...its[0], category: "readers", billing: "once", qty: 1 }])).toBe(true);
    expect(hasFirstShipment([...its, { ...its[0], category: "readers", billing: "once", qty: 0 }])).toBe(false);
  });

  it("explains a refusal caused by subscription only (review N2)", async () => {
    const { q } = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, [ITEMS[0], SERVICE]);
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: q.token }), searchParams: Promise.resolve({ open: "1", e: "subonly" }) }));
    expect(html).toContain("Subscription only needs a monthly plan on the quote. Untick it or ask your Labb rep.");
  });

  it("records every agreement the form listed, even one whose items were left off", async () => {
    const [c] = await sql()<{ id: string }[]>`insert into quote_contracts (title, filename, size_bytes, data, sha256, audience, auto_rule)
      values ('Kit price agreement', 'kits.pdf', 3, ${Buffer.from("pdf")}, 'abc123', 'both', 'kits') returning id::text`;
    const { q } = await sentQuote({ design: "v2" } as Partial<SalesQuote>, KIT_ITEMS);
    expect(await post(signForm(q.token, { subscription_only: "1" }))).toBe(CHECKOUT);
    const r = await row(q.id);
    expect((r.signed_contracts as { id: string }[] | null)?.map((x) => x.id)).toEqual([c.id]);
  });

  it("the print page (the quote document and PDF) shows only what was accepted", async () => {
    const { q } = await sentQuote({ design: "v2" } as Partial<SalesQuote>, KIT_ITEMS);
    await post(signForm(q.token, { subscription_only: "1" }));
    const res = await PRINT(new Request(`${SITE}/quote/${q.token}/print`), { params: Promise.resolve({ token: q.token }) });
    expect(res.status).toBe(200);
    const doc = await res.text();
    expect(doc).toContain("Labb software");
    expect(doc).not.toContain("12 panel cup");
    expect(doc).not.toContain("Reader");
    expect(doc).not.toContain("$949.00");
  });

  it("the accept form offers the choice only when the quote has one-time items", async () => {
    const a = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, KIT_ITEMS);
    const html = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: a.q.token }), searchParams: Promise.resolve({ open: "1" }) }));
    expect(html).toContain('name="subscription_only"');
    expect(html).toContain("Subscription only. Labb will set up my first order with me.");
    const b = await sentQuote({ expires_on: new Date(Date.now() + 30 * 86400000) }, [ITEMS[1]]);
    const html2 = renderToStaticMarkup(await QuotePage({ params: Promise.resolve({ token: b.q.token }), searchParams: Promise.resolve({ open: "1" }) }));
    expect(html2).not.toContain('name="subscription_only"');
  });
});

describe("newFlowCopy", () => {
  it("replaces the due row and the shipping and tax sentences in the default template", () => {
    const out = newFlowCopy(DEFAULT_TEMPLATE);
    expect(out.split(NEW_FLOW_BILLING_NOTE).length - 1).toBe(1);
    expect(out).not.toContain("Due at acceptance");
    expect(out).not.toContain("$14.76 per box");
    expect(out.toLowerCase()).not.toContain("added at checkout");
    expect(out).not.toContain("{{shipping_total}}");
    expect(out).toContain('<td class="num">Shipping</td>');
    expect(out).not.toContain("{{due_today}}");
    expect(out).not.toContain("after the first month");
  });

  it("handles the station template's phrases (migrations 053/056 and renderQuote's shipping sentence)", () => {
    const station = `<table class="totals">
    <tr><td>One time: hardware and rapid tests</td><td class="num">{{one_time_total}}</td></tr>
    <tr><td>Shipping</td><td class="num">Added at checkout</td></tr>
    <tr><td>Tax</td><td class="num">Added at checkout</td></tr>
    <tr class="grand"><td>Total due at order (includes the first month of software)</td><td class="num">{{due_today}}</td></tr>
  </table>
  <ul><li>Shipping is $14.76 per box of 25 test kits and is included in the total. Applicable taxes are added at checkout.</li><li>Shipping and applicable taxes are shown separately.</li><li>Other note.</li></ul>`;
    const out = newFlowCopy(station);
    expect(out.split(NEW_FLOW_BILLING_NOTE).length - 1).toBe(1);
    expect(out).not.toContain("Total due at order");
    expect(out.toLowerCase()).not.toContain("at checkout");
    expect(out).not.toContain("$14.76 per box");
    expect(out).not.toContain("shown separately");
    expect(out).not.toMatch(/<li>\s*<\/li>/);
    expect(out).toContain("<li>Other note.</li>");
    expect(out).toContain('<td class="num">Shipping</td>');
  });
});

describe("onScheduled", () => {
  it("logs the lead event with the start date", async () => {
    const { q, lead } = await sentQuote({ status: "scheduled", flow: "lead-to-client", start_date: new Date("2027-01-04T00:00:00Z") });
    await onScheduled(String(q.id));
    const ev = await sql()<{ event: string; detail: string }[]>`select event, detail from lead_events where lead_id = ${lead.id}`;
    expect(ev.map((e) => e.detail)).toContainEqual(expect.stringMatching(/^Card saved for quote Q-\d{4}-\d{4}; starts 2027-01-04$/));
  });
});
