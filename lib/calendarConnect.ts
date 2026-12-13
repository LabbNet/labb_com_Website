import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { absoluteUrl } from "@/lib/site";

// CPP members connect their own Google Calendar or Outlook (Microsoft 365) with one click (OAuth).
// Labb then reads only when they're busy, and adds the appointments they book (from a quote, a lead or
// their booking page) to that calendar. Turned on by settings in Render:
//   Google:    GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET (Google Cloud OAuth client, web app)
//   Microsoft: MS_CALENDAR_CLIENT_ID, MS_CALENDAR_CLIENT_SECRET (Entra app registration, any organization
//              and personal accounts, delegated Calendars.ReadWrite). Separate from Labb's own MS_* app.
// Both use the redirect address https://labb.com/api/members/calendar/callback.

export type CalProvider = "google" | "microsoft";
export const PROVIDERS: { value: CalProvider; label: string }[] = [
  { value: "google", label: "Google Calendar" },
  { value: "microsoft", label: "Outlook / Microsoft 365" },
];
export const providerLabel = (p: string) => PROVIDERS.find((x) => x.value === p)?.label ?? p;
export const isProvider = (p: string): p is CalProvider => p === "google" || p === "microsoft";

export function providerOn(p: CalProvider) {
  return p === "google"
    ? !!(process.env.GOOGLE_CALENDAR_CLIENT_ID && process.env.GOOGLE_CALENDAR_CLIENT_SECRET)
    : !!(process.env.MS_CALENDAR_CLIENT_ID && process.env.MS_CALENDAR_CLIENT_SECRET);
}

export const redirectUri = () => absoluteUrl("/api/members/calendar/callback");

const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events.owned", "https://www.googleapis.com/auth/calendar.freebusy"];
const MS_SCOPES = ["offline_access", "openid", "email", "User.Read", "Calendars.ReadWrite"];
const MS_BASE = "https://login.microsoftonline.com/common/oauth2/v2.0";

// ---- Signed state: ties the sign-in that comes back to the member who started it (10 minutes). ----
const secret = () => process.env.SESSION_SECRET || "local-dev-secret";
export function makeState(memberId: string, provider: CalProvider, now = Date.now()) {
  const body = `${memberId}.${provider}.${now}`;
  const sig = createHmac("sha256", secret()).update(`calendar-connect:${body}`).digest("base64url");
  return Buffer.from(`${body}.${sig}`).toString("base64url");
}
export function readState(state: string, now = Date.now()): { memberId: string; provider: CalProvider } | null {
  let raw = "";
  try { raw = Buffer.from(state, "base64url").toString("utf8"); } catch { return null; }
  const [memberId, provider, ts, sig] = raw.split(".");
  if (!memberId || !provider || !ts || !sig || !isProvider(provider)) return null;
  const want = createHmac("sha256", secret()).update(`calendar-connect:${memberId}.${provider}.${ts}`).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!(now - Number(ts) >= 0 && now - Number(ts) < 10 * 60000)) return null;
  return { memberId, provider };
}

// ---- Tokens are encrypted at rest (AES-256-GCM). Key: CALENDAR_TOKEN_KEY, else derived from SESSION_SECRET. ----
const key = () => createHash("sha256").update(process.env.CALENDAR_TOKEN_KEY || `calendar-tokens:${secret()}`).digest();
export function seal(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}
export function unseal(sealed: string) {
  const [v, iv, tag, enc] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Unreadable calendar token.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}

// ---- Sign-in ----
export function authUrl(provider: CalProvider, state: string) {
  if (provider === "google") {
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID!, redirect_uri: redirectUri(), response_type: "code",
      scope: GOOGLE_SCOPES.join(" "), access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }
  const q = new URLSearchParams({
    client_id: process.env.MS_CALENDAR_CLIENT_ID!, redirect_uri: redirectUri(), response_type: "code", response_mode: "query",
    scope: MS_SCOPES.join(" "), prompt: "select_account", state,
  });
  return `${MS_BASE}/authorize?${q}`;
}

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string; error_description?: string };

async function tokenCall(provider: CalProvider, params: Record<string, string>): Promise<TokenReply> {
  const google = provider === "google";
  const body = new URLSearchParams({
    client_id: google ? process.env.GOOGLE_CALENDAR_CLIENT_ID! : process.env.MS_CALENDAR_CLIENT_ID!,
    client_secret: google ? process.env.GOOGLE_CALENDAR_CLIENT_SECRET! : process.env.MS_CALENDAR_CLIENT_SECRET!,
    ...(google ? {} : { scope: MS_SCOPES.join(" ") }),
    ...params,
  });
  const res = await fetch(google ? "https://oauth2.googleapis.com/token" : `${MS_BASE}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(15000),
  });
  const j = (await res.json().catch(() => ({}))) as TokenReply;
  if (!res.ok || !j.access_token) throw new Error(`${google ? "Google" : "Microsoft"} sign-in failed: ${(j.error_description || j.error || res.status).toString().split("\r")[0].slice(0, 200)}`);
  return j;
}

function emailFromIdToken(idToken?: string) {
  try {
    const p = JSON.parse(Buffer.from((idToken || "").split(".")[1] || "", "base64url").toString("utf8")) as { email?: string; preferred_username?: string };
    return p.email || p.preferred_username || null;
  } catch { return null; }
}

// The member came back from Google or Microsoft with a code: save the connection (replacing any other).
export async function finishConnect(memberId: string, provider: CalProvider, code: string) {
  const t = await tokenCall(provider, { code, redirect_uri: redirectUri(), grant_type: "authorization_code" });
  if (!t.refresh_token) throw new Error("The calendar didn't grant ongoing access. Please try connecting again.");
  let email = emailFromIdToken(t.id_token);
  if (provider === "microsoft") {
    const me = await graph<{ mail?: string; userPrincipalName?: string }>(t.access_token!, "GET", "/me?$select=mail,userPrincipalName").catch(() => null);
    email = me?.mail || me?.userPrincipalName || email;
  }
  const expires = new Date(Date.now() + (t.expires_in || 3000) * 1000);
  await sql()`insert into member_calendars (member_id, provider, account_email, access_token, refresh_token, expires_at, connected_at, error)
    values (${memberId}, ${provider}, ${email}, ${seal(t.access_token!)}, ${seal(t.refresh_token)}, ${expires}, now(), null)
    on conflict (member_id) do update set provider = excluded.provider, account_email = excluded.account_email, access_token = excluded.access_token,
      refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, connected_at = now(), error = null`;
  return { email };
}

export type Connection = { member_id: string; provider: CalProvider; account_email: string | null; connected_at: Date; error: string | null };
export async function connectionFor(memberId: string): Promise<Connection | null> {
  const [c] = await sql()<Connection[]>`select member_id, provider, account_email, connected_at, error from member_calendars where member_id = ${memberId}`.catch(() => []);
  return c ?? null;
}

export async function disconnect(memberId: string) {
  const db = sql();
  const [c] = await db<{ provider: CalProvider; refresh_token: string }[]>`delete from member_calendars where member_id = ${memberId} returning provider, refresh_token`;
  // Google lets us revoke the grant right away; Microsoft grants are removed from the account's app settings.
  if (c?.provider === "google") {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(unseal(c.refresh_token))}`, { method: "POST", signal: AbortSignal.timeout(10000) }); } catch { /* already gone */ }
  }
  await db`delete from host_busy where host_id = ${memberId}`;
  return !!c;
}

// A fresh access token for the member's calendar, refreshing it when it's about to expire.
async function accessToken(memberId: string): Promise<{ token: string; provider: CalProvider } | null> {
  const db = sql();
  const [c] = await db<{ provider: CalProvider; access_token: string | null; refresh_token: string; expires_at: Date | null }[]>`
    select provider, access_token, refresh_token, expires_at from member_calendars where member_id = ${memberId}`.catch(() => []);
  if (!c || !providerOn(c.provider)) return null;
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() > Date.now() + 120_000) return { token: unseal(c.access_token), provider: c.provider };
  try {
    const t = await tokenCall(c.provider, { refresh_token: unseal(c.refresh_token), grant_type: "refresh_token" });
    const expires = new Date(Date.now() + (t.expires_in || 3000) * 1000);
    // Microsoft hands out a new refresh token each time; keep the newest.
    await db`update member_calendars set access_token = ${seal(t.access_token!)}, expires_at = ${expires}, error = null
      ${t.refresh_token ? db`, refresh_token = ${seal(t.refresh_token)}` : db``} where member_id = ${memberId}`;
    return { token: t.access_token!, provider: c.provider };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "The calendar connection stopped working.";
    await db`update member_calendars set error = ${`${msg} Reconnect your calendar.`.slice(0, 300)} where member_id = ${memberId}`;
    throw e;
  }
}

async function graph<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path.startsWith("https://") ? path : `https://graph.microsoft.com/v1.0${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: 'outlook.timezone="UTC"' },
  });
  if (res.status === 202 || res.status === 204) return undefined as T;
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Outlook: ${(j as { error?: { message?: string } }).error?.message || res.status}`);
  return j as T;
}

async function google<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  if (res.status === 204 || res.status === 410) return undefined as T; // 410: already deleted
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Calendar: ${(j as { error?: { message?: string } }).error?.message || res.status}`);
  return j as T;
}

// Graph returns UTC times without a zone marker (we ask for UTC).
const utc = (s: string) => new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);

// ---- Busy times ----
export async function connectedBusy(memberId: string, from: Date, to: Date): Promise<{ start: Date; end: Date }[] | null> {
  const a = await accessToken(memberId);
  if (!a) return null;
  if (a.provider === "google") {
    const r = await google<{ calendars?: Record<string, { busy?: { start: string; end: string }[] }> }>(a.token, "POST", "/freeBusy",
      { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] });
    return (r.calendars?.primary?.busy || []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
  }
  type Ev = { start: { dateTime: string }; end: { dateTime: string }; showAs?: string; isCancelled?: boolean };
  const out: { start: Date; end: Date }[] = [];
  let next: string | undefined = `/me/calendarView?startDateTime=${from.toISOString()}&endDateTime=${to.toISOString()}&$select=start,end,showAs,isCancelled&$top=250`;
  for (let page = 0; next && page < 20; page++) {
    const r: { value?: Ev[]; "@odata.nextLink"?: string } = await graph(a.token, "GET", next);
    for (const e of r.value || []) if (!e.isCancelled && e.showAs !== "free") out.push({ start: utc(e.start.dateTime), end: utc(e.end.dateTime) });
    next = r["@odata.nextLink"];
  }
  return out;
}

// ---- Appointments on the member's calendar ----
// The prospect gets Labb's emailed invite, so the event is added to the member's calendar without
// attendees (no second invitation from Google or Outlook).
export type CalEvent = { title: string; start: Date; end: Date; details: string; location: string };

export async function addEvent(memberId: string, e: CalEvent): Promise<{ id: string; provider: CalProvider } | null> {
  const a = await accessToken(memberId);
  if (!a) return null;
  if (a.provider === "google") {
    const r = await google<{ id: string }>(a.token, "POST", "/calendars/primary/events", {
      summary: e.title, description: e.details, location: e.location,
      start: { dateTime: e.start.toISOString() }, end: { dateTime: e.end.toISOString() },
      reminders: { useDefault: true },
    });
    return { id: r.id, provider: "google" };
  }
  const r = await graph<{ id: string }>(a.token, "POST", "/me/events", {
    subject: e.title, body: { contentType: "text", content: e.details }, location: { displayName: e.location },
    start: { dateTime: e.start.toISOString().replace("Z", ""), timeZone: "UTC" }, end: { dateTime: e.end.toISOString().replace("Z", ""), timeZone: "UTC" },
  });
  return { id: r.id, provider: "microsoft" };
}

export async function removeEvent(memberId: string, provider: string, eventId: string) {
  const a = await accessToken(memberId);
  if (!a || a.provider !== provider) return false;
  if (a.provider === "google") await google(a.token, "DELETE", `/calendars/primary/events/${encodeURIComponent(eventId)}`);
  else await graph(a.token, "DELETE", `/me/events/${encodeURIComponent(eventId)}`).catch((err) => { if (!/not found/i.test(String(err))) throw err; });
  return true;
}

// Add a booked Labb meeting to the host's connected calendar and remember the event. Never throws:
// a calendar problem must not stop the booking (the invite email still carries the .ics file).
export async function pushMeeting(meetingId: string | number): Promise<boolean> {
  const db = sql();
  try {
    const [g] = await db<{ host_id: string; starts_at: Date; ends_at: Date; room_url: string; kind: string; notes: string | null; cal_event_id: string | null;
      first_name: string | null; last_name: string | null; company: string | null; email: string; phone: string | null }[]>`
      select g.host_id, g.starts_at, g.ends_at, g.room_url, g.kind, g.notes, g.cal_event_id, l.first_name, l.last_name, l.company, l.email, l.phone
      from lead_meetings g join leads l on l.id = g.lead_id join member_calendars c on c.member_id = g.host_id
      where g.id = ${meetingId} and g.status = 'booked'`;
    if (!g || g.cal_event_id) return false;
    const who = [g.first_name, g.last_name].filter(Boolean).join(" ") || g.email;
    const label = g.kind === "demo" ? "Demo" : g.kind === "close" ? "Quote review" : "Call";
    const ev = await addEvent(g.host_id, {
      title: `${label}: ${g.company && g.company !== who ? `${who}, ${g.company}` : who}`,
      start: new Date(g.starts_at), end: new Date(g.ends_at), location: g.room_url,
      details: `Video meeting: ${g.room_url}\n${who} · ${g.email}${g.phone ? ` · ${g.phone}` : ""}${g.notes ? `\n\nNote: ${g.notes}` : ""}\n\nBooked through Labb.`,
    });
    if (!ev) return false;
    await db`update lead_meetings set cal_event_id = ${ev.id}, cal_provider = ${ev.provider} where id = ${meetingId}`;
    return true;
  } catch (e) {
    console.error("[calendar] add event failed", e instanceof Error ? e.message : e);
    return false;
  }
}

// Remove a cancelled or moved meeting's event from the host's connected calendar. Never throws.
export async function pullMeeting(meetingId: string | number): Promise<boolean> {
  const db = sql();
  try {
    const [g] = await db<{ host_id: string; cal_event_id: string | null; cal_provider: string | null }[]>`
      select host_id, cal_event_id, cal_provider from lead_meetings where id = ${meetingId}`;
    if (!g?.cal_event_id || !g.cal_provider) return false;
    await removeEvent(g.host_id, g.cal_provider, g.cal_event_id);
    await db`update lead_meetings set cal_event_id = null, cal_provider = null where id = ${meetingId}`;
    return true;
  } catch (e) {
    console.error("[calendar] remove event failed", e instanceof Error ? e.message : e);
    return false;
  }
}
