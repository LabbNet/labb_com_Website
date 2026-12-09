import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTOPAY_CONSENT_TEXT, LC_KIND, NEW_FLOW_BILLING_NOTE, START_DATE_MAX_DAYS, freddyConfig, isNewFlowQuote,
  leadToClientEnabled, todayEt, usesHandoverFlow, validStartDate, ymd,
} from "@/lib/leadToClient";
import { SIGNED_STATES, isLockedStatus } from "@/lib/salesQuotes";

const ENV_KEYS = ["LEAD_TO_CLIENT", "STRIPE_SECRET_KEY", "FREDDY_API_BASE_URL", "FREDDY_ONBOARDING_SECRET"] as const;
const SECRET = "o".repeat(40);
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});
function flagOn() {
  process.env.LEAD_TO_CLIENT = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.FREDDY_API_BASE_URL = "https://freddy.example.test/";
  process.env.FREDDY_ONBOARDING_SECRET = SECRET;
}

describe("constants", () => {
  it("consent text is Freddy's exact autopay wording", () => {
    expect(AUTOPAY_CONSENT_TEXT).toBe(
      "I authorize Ramsey Diagnostics Corporation d.b.a. Labb to save this card and charge it for the full balance of each future Labb invoice, when the invoice is created. This continues until I turn autopay off, which I can do at any time from the link in any autopay receipt or by emailing billing@labb.com. I'll get a receipt by email for every payment.",
    );
    expect(AUTOPAY_CONSENT_TEXT).not.toContain("\n");
    expect(AUTOPAY_CONSENT_TEXT).not.toContain("  ");
  });
  it("new-flow billing note is the O4 wording", () => {
    expect(NEW_FLOW_BILLING_NOTE).toBe(
      "Nothing is charged today. Your card on file is billed on your start date: software per your term, and equipment when it ships, with shipping at standard UPS rates. Taxes are added where they apply.",
    );
  });
  it("kind and max days", () => {
    expect(LC_KIND).toBe("lead-to-client");
    expect(START_DATE_MAX_DAYS).toBe(90);
  });
});

describe("dates", () => {
  it("todayEt follows the America/New_York day boundary", () => {
    expect(todayEt(new Date("2027-01-04T04:30:00Z"))).toBe("2027-01-03");
    expect(todayEt(new Date("2027-01-04T05:05:00Z"))).toBe("2027-01-04");
    expect(todayEt(new Date("2027-07-04T03:59:00Z"))).toBe("2027-07-03");
    expect(todayEt(new Date("2027-07-04T04:01:00Z"))).toBe("2027-07-04");
  });
  it("validStartDate allows today through today + 90", () => {
    expect(validStartDate("2027-01-03", "2027-01-03")).toBe(true);
    expect(validStartDate("2027-01-02", "2027-01-03")).toBe(false);
    expect(validStartDate("2027-04-03", "2027-01-03")).toBe(true);
    expect(validStartDate("2027-04-04", "2027-01-03")).toBe(false);
    expect(validStartDate("2027-02-30", "2027-01-03")).toBe(false);
    expect(validStartDate("x", "2027-01-03")).toBe(false);
    expect(validStartDate("2027-1-05", "2027-01-03")).toBe(false);
  });
  it("ymd reads a postgres date (UTC midnight)", () => {
    expect(ymd(new Date("2027-01-04T00:00:00Z"))).toBe("2027-01-04");
  });
});

describe("flag and config", () => {
  it("is off unless every setting is present", () => {
    expect(leadToClientEnabled()).toBe(false);
    flagOn();
    expect(leadToClientEnabled()).toBe(true);
    for (const k of ENV_KEYS) {
      flagOn();
      delete process.env[k];
      expect(leadToClientEnabled(), k).toBe(false);
    }
    flagOn();
    process.env.LEAD_TO_CLIENT = "off";
    expect(leadToClientEnabled()).toBe(false);
  });
  it("freddyConfig strips the trailing slash and checks the URL and secret", () => {
    flagOn();
    expect(freddyConfig()).toEqual({ baseUrl: "https://freddy.example.test", secret: SECRET });
    process.env.FREDDY_ONBOARDING_SECRET = "s".repeat(31);
    expect(freddyConfig()).toBeNull();
    process.env.FREDDY_ONBOARDING_SECRET = SECRET;
    process.env.FREDDY_API_BASE_URL = "http://example.com";
    expect(freddyConfig()).toBeNull();
    process.env.FREDDY_API_BASE_URL = "http://localhost:8080";
    expect(freddyConfig()?.baseUrl).toBe("http://localhost:8080");
    process.env.FREDDY_API_BASE_URL = "http://127.0.0.1:8080/";
    expect(freddyConfig()?.baseUrl).toBe("http://127.0.0.1:8080");
    process.env.FREDDY_API_BASE_URL = "not a url";
    expect(freddyConfig()).toBeNull();
  });
  it("usesHandoverFlow only for labb-card quotes without a member", () => {
    flagOn();
    expect(usesHandoverFlow({ payment_mode: "labb-card", member_id: null })).toBe(true);
    expect(usesHandoverFlow({ payment_mode: "labb-invoice", member_id: null })).toBe(false);
    expect(usesHandoverFlow({ payment_mode: "partner", member_id: null })).toBe(false);
    expect(usesHandoverFlow({ payment_mode: "labb-card", member_id: "7" })).toBe(false);
    delete process.env.LEAD_TO_CLIENT;
    expect(usesHandoverFlow({ payment_mode: "labb-card", member_id: null })).toBe(false);
  });
  it("isNewFlowQuote", () => {
    const base = { payment_mode: "labb-card" as const, member_id: null };
    expect(isNewFlowQuote({ ...base, flow: "lead-to-client", status: "scheduled" })).toBe(true);
    flagOn();
    expect(isNewFlowQuote({ ...base, flow: null, status: "signed" })).toBe(false);
    expect(isNewFlowQuote({ ...base, flow: "checkout", status: "paid" })).toBe(false);
    expect(isNewFlowQuote({ ...base, flow: null, status: "sent" })).toBe(true);
    expect(isNewFlowQuote({ ...base, member_id: "7", flow: null, status: "sent" })).toBe(false);
  });
});

describe("locked statuses", () => {
  it("every signed state is locked, open ones are not", () => {
    expect([...SIGNED_STATES]).toEqual(["signed", "paid", "scheduled", "started", "handover_failed"]);
    for (const s of SIGNED_STATES) expect(isLockedStatus(s), s).toBe(true);
    for (const s of ["draft", "sent", "viewed", "declined", "expired"]) expect(isLockedStatus(s), s).toBe(false);
  });
});
