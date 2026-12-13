import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CPP members' one-click calendar connection: the signed sign-in state, encrypted tokens, busy times read
// from Google or Outlook, and appointments booked from a quote landing on (and coming off) their calendar.
// Google and Microsoft are faked with a stubbed fetch; mail is faked as sent. Nothing leaves this machine.
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { sql } from "@/lib/db";
import { authUrl, makeState, readState, seal, unseal, pushMeeting } from "@/lib/calendarConnect";
import { syncHostCalendar } from "@/lib/calsync";
import { cancelMemberMeeting, memberSlots, scheduleMemberMeeting } from "@/lib/meetings";
import { makeLead, makeMember, makeQuote, resetDb } from "./helpers";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
function fakeFetch(replies: (c: Call) => unknown) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const c = { url: String(input), method: init?.method || "GET", body: typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init?.body };
    calls.push(c);
    const r = replies(c);
    return r === 204 ? new Response(null, { status: 204 }) : new Response(JSON.stringify(r ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
}

const ENV = { GOOGLE_CALENDAR_CLIENT_ID: "gid", GOOGLE_CALENDAR_CLIENT_SECRET: "gsecret", MS_CALENDAR_CLIENT_ID: "mid", MS_CALENDAR_CLIENT_SECRET: "msecret" };
beforeEach(async () => {
  await resetDb();
  Object.assign(process.env, ENV);
  mail.sendMail.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

async function memberWithCalendar(provider: "google" | "microsoft") {
  const m = await makeMember();
  await sql()`update members set clinic = 'Acme Testing', cpp_status = 'active' where id = ${m.id}`;
  for (let d = 0; d < 7; d++) await sql()`insert into meeting_hours (member_id, dow, start_min, end_min) values (${m.id}, ${d}, 540, 1020)`;
  await sql()`insert into member_calendars (member_id, provider, account_email, access_token, refresh_token, expires_at)
    values (${m.id}, ${provider}, 'dana@acme.test', ${seal("access-1")}, ${seal("refresh-1")}, now() + interval '1 hour')`;
  return { ...m, clinic: "Acme Testing" };
}
async function partnerLead(memberId: string) {
  return makeLead({ owner: "partner", partner_id: memberId, company: "Riverside Logistics", first_name: "Mark", last_name: "Ellis" } as never);
}

describe("sign-in state and tokens", () => {
  it("accepts its own state for 10 minutes and rejects tampering", () => {
    const st = makeState("11111111-1111-1111-1111-111111111111", "google", 1_000_000);
    expect(readState(st, 1_000_000 + 60_000)).toEqual({ memberId: "11111111-1111-1111-1111-111111111111", provider: "google" });
    expect(readState(st, 1_000_000 + 11 * 60_000)).toBeNull();
    const raw = Buffer.from(st, "base64url").toString().replace("google", "microsoft");
    expect(readState(Buffer.from(raw).toString("base64url"), 1_000_000)).toBeNull();
    expect(readState("garbage")).toBeNull();
  });

  it("encrypts tokens at rest", () => {
    const s = seal("secret-token");
    expect(s).not.toContain("secret-token");
    expect(unseal(s)).toBe("secret-token");
  });

  it("asks Google only for availability and events on the member's own calendars", () => {
    const u = new URL(authUrl("google", "st"));
    expect(u.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/calendar.freebusy");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("redirect_uri")).toBe("https://labb.test/api/members/calendar/callback");
    expect(new URL(authUrl("microsoft", "st")).searchParams.get("scope")).toContain("Calendars.ReadWrite");
  });
});

describe("busy times from the connected calendar", () => {
  it("Google: blocks the busy times freeBusy returns", async () => {
    const m = await memberWithCalendar("google");
    const s = new Date(Date.now() + 5 * 86400000), e = new Date(s.getTime() + 3600000);
    fakeFetch((c) => (c.url.endsWith("/freeBusy") ? { calendars: { primary: { busy: [{ start: s.toISOString(), end: e.toISOString() }] } } } : {}));
    const r = await syncHostCalendar(m.id);
    expect(r).toEqual({ ok: true, count: 1 });
    const rows = await sql()<{ starts_at: Date }[]>`select starts_at from host_busy where host_id = ${m.id}`;
    expect(rows.map((x) => new Date(x.starts_at).toISOString())).toEqual([s.toISOString()]);
  });

  it("Outlook: skips free and cancelled events, reads UTC times", async () => {
    const m = await memberWithCalendar("microsoft");
    fakeFetch((c) => (c.url.includes("/me/calendarView") ? { value: [
      { start: { dateTime: "2027-01-05T15:00:00.0000000" }, end: { dateTime: "2027-01-05T16:00:00.0000000" }, showAs: "busy" },
      { start: { dateTime: "2027-01-06T15:00:00.0000000" }, end: { dateTime: "2027-01-06T16:00:00.0000000" }, showAs: "free" },
      { start: { dateTime: "2027-01-07T15:00:00.0000000" }, end: { dateTime: "2027-01-07T16:00:00.0000000" }, showAs: "busy", isCancelled: true },
    ] } : {}));
    expect(await syncHostCalendar(m.id)).toEqual({ ok: true, count: 1 });
    const [row] = await sql()<{ starts_at: Date }[]>`select starts_at from host_busy where host_id = ${m.id}`;
    expect(new Date(row.starts_at).toISOString()).toBe("2027-01-05T15:00:00.000Z");
  });

  it("refreshes an expired token and saves Microsoft's new refresh token", async () => {
    const m = await memberWithCalendar("microsoft");
    await sql()`update member_calendars set expires_at = now() - interval '1 minute' where member_id = ${m.id}`;
    fakeFetch((c) => (c.url.endsWith("/token") ? { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 } : { value: [] }));
    expect((await syncHostCalendar(m.id)).ok).toBe(true);
    expect(String(calls[0].body)).toContain("refresh_token=refresh-1");
    const [c] = await sql()<{ access_token: string; refresh_token: string }[]>`select access_token, refresh_token from member_calendars where member_id = ${m.id}`;
    expect(unseal(c.access_token)).toBe("access-2");
    expect(unseal(c.refresh_token)).toBe("refresh-2");
  });
});

describe("appointments booked from a quote", () => {
  it("lands on the member's Google Calendar, emails the prospect from the member, and comes off when cancelled", async () => {
    const m = await memberWithCalendar("google");
    const lead = await partnerLead(m.id);
    const { q } = await makeQuote({ lead_id: lead.id, member_id: m.id, rep_id: m.id, kind: "employer" });
    fakeFetch((c) => (c.method === "POST" && c.url.endsWith("/calendars/primary/events") ? { id: "evt-1" } : c.method === "DELETE" ? 204 : {}));
    const [start] = await memberSlots(m.id, 45);
    const r = await scheduleMemberMeeting(lead, { id: m.id, name: m.name, email: m.email, clinic: m.clinic, meeting_url: null },
      { kind: "demo", start, note: "Walk through LabbHR", quoteId: String(q.id), by: { id: m.id, name: m.name } });
    expect(r.onCalendar).toBe(true);

    const ev = calls.find((c) => c.method === "POST" && c.url.endsWith("/events"))!.body as { summary: string; start: { dateTime: string }; end: { dateTime: string }; attendees?: unknown };
    expect(ev.summary).toBe("Demo: Mark Ellis, Riverside Logistics");
    expect(new Date(ev.end.dateTime).getTime() - new Date(ev.start.dateTime).getTime()).toBe(45 * 60000);
    expect(ev.attendees).toBeUndefined(); // Labb's emailed invite is the prospect's only invitation

    const [g] = await sql()<{ id: string; cal_event_id: string; quote_id: string }[]>`select id::text, cal_event_id, quote_id::text from lead_meetings where lead_id = ${lead.id}`;
    expect(g).toMatchObject({ cal_event_id: "evt-1", quote_id: String(q.id) });

    const toLead = mail.sendMail.mock.calls.find((c) => c[0] === lead.email)!;
    expect(toLead[1]).toContain("Labb demo with Acme Testing");
    expect(toLead[4]).toMatchObject({ from: "Acme Testing via Labb <info@mail.labb.com>", replyTo: m.email });
    const toMember = mail.sendMail.mock.calls.find((c) => c[0] === m.email)!;
    expect((toMember[4] as { attachments: unknown[] }).attachments).toEqual([]); // already on their calendar

    expect(await cancelMemberMeeting(m.id, g.id)).toBe(true);
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/calendars/primary/events/evt-1"))).toBe(true);
    const [after] = await sql()<{ status: string; cal_event_id: string | null }[]>`select status, cal_event_id from lead_meetings where id = ${g.id}`;
    expect(after).toEqual({ status: "cancelled", cal_event_id: null });
    const cancel = mail.sendMail.mock.calls.filter((c) => c[0] === lead.email).at(-1)!;
    expect(cancel[1]).toContain("your call with Acme Testing");
  });

  it("refuses a time that's no longer open, and a 45 minute demo needs 45 free minutes", async () => {
    const m = await memberWithCalendar("google");
    const lead = await partnerLead(m.id);
    fakeFetch(() => ({ id: "evt-x" }));
    const thirty = await memberSlots(m.id, 30), fortyFive = await memberSlots(m.id, 45);
    // The last half hour of a day fits a 30 minute call but not a demo.
    const last = thirty.find((t) => !fortyFive.some((x) => x.getTime() === t.getTime()))!;
    expect(last).toBeTruthy();
    const member = { id: m.id, name: m.name, email: m.email, clinic: m.clinic, meeting_url: null };
    await expect(scheduleMemberMeeting(lead, member, { kind: "demo", start: last, by: { id: m.id, name: m.name } })).rejects.toThrow(/no longer open/);
    await scheduleMemberMeeting(lead, member, { kind: "discussion", start: last, by: { id: m.id, name: m.name } });
    await expect(scheduleMemberMeeting(lead, member, { kind: "discussion", start: last, by: { id: m.id, name: m.name } })).rejects.toThrow(/no longer open/);
  });

  it("without a connected calendar the booking still works and the member gets a calendar file", async () => {
    const m = await memberWithCalendar("google");
    await sql()`delete from member_calendars where member_id = ${m.id}`;
    const lead = await partnerLead(m.id);
    fakeFetch(() => { throw new Error("no network expected"); });
    const [start] = await memberSlots(m.id, 30);
    const r = await scheduleMemberMeeting(lead, { id: m.id, name: m.name, email: m.email, clinic: m.clinic, meeting_url: null },
      { kind: "close", start, by: { id: m.id, name: m.name } });
    expect(r.onCalendar).toBe(false);
    expect(calls).toEqual([]);
    const toMember = mail.sendMail.mock.calls.find((c) => c[0] === m.email)!;
    expect((toMember[4] as { attachments: unknown[] }).attachments).toHaveLength(1);
  });

  it("a calendar error never stops the booking", async () => {
    const m = await memberWithCalendar("google");
    const lead = await partnerLead(m.id);
    const [start] = await memberSlots(m.id, 30);
    const [g] = await sql()<{ id: string }[]>`insert into lead_meetings (lead_id, host_id, starts_at, ends_at, room_url) values (${lead.id}, ${m.id}, ${start}, ${new Date(start.getTime() + 1800000)}, 'https://meet.jit.si/x') returning id::text`;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 })));
    expect(await pushMeeting(g.id)).toBe(false);
  });
});
