import { beforeEach, describe, expect, it, vi } from "vitest";

// Audience send through POST /api/admin/email when messages go out. Only sendCampaign in lib/broadcast
// is replaced (it returns canned counts and records the call); nothing reaches a mail provider. Pins the
// old route's success and partial-failure behavior: campaign status and counts, flash text and kind.
const scope = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
const send = vi.hoisted(() => ({ result: { sent: 0, failed: 0 } as { sent: number; failed: number; error?: string }, calls: [] as string[] }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({
    get: (n: string) => (scope.cookies.has(n) ? { name: n, value: scope.cookies.get(n)! } : undefined),
    has: (n: string) => scope.cookies.has(n),
    set: (n: string, v: string) => void scope.cookies.set(n, v),
    delete: (n: string) => void scope.cookies.delete(n),
  }),
}));
vi.mock("@/lib/broadcast", async (orig) => {
  const real = await orig<typeof import("@/lib/broadcast")>();
  return {
    ...real,
    sendCampaign: async (c: { id: string }) => {
      send.calls.push(c.id);
      return { ...send.result };
    },
  };
});

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import { mailProviders } from "@/lib/mail";
import { COOKIE, sign } from "@/lib/session";
import { POST } from "@/app/api/admin/email/route";
import { makeAdmin, makeMember, resetDb } from "./helpers";

const SITE = "https://labb.test";

beforeEach(async () => {
  expect(mailProviders()).toEqual([]);
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": "10.1.2.3" });
  scope.cookies = new Map();
  send.calls = [];
});

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

async function post(body: Record<string, string>) {
  const res = await POST(
    new Request(`${SITE}/api/admin/email`, {
      method: "POST",
      headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    }),
  );
  expect(res.status).toBe(303);
  const loc = new URL(res.headers.get("location")!);
  return loc.pathname + loc.search;
}

const flash = () => JSON.parse(scope.cookies.get("labb_flash") ?? "null") as { msg: string; kind: string } | null;
const campaign = async (id: string) =>
  (await sql()<{ status: string; recipients: number; sent: number; failed: number; error: string | null; sent_by: string | null }[]>`
    select status, recipients, sent, failed, error, sent_by from email_campaigns where id = ${id}`)[0];
const audits = () => sql()<{ channel: string; action: string; detail: string | null }[]>`select channel, action, detail from admin_events order by id`;

async function twoRecipients() {
  const admin = await makeAdmin();
  await signIn(admin);
  await makeMember({ email: "cpp1@example.test" });
  await makeMember({ email: "cpp2@example.test" });
  const [r] = await sql()<{ id: string }[]>`
    insert into email_campaigns (audience, subject, preheader, html, wrap, created_by)
    values ('cpp', 'Spring update', 'News', '<p>Hello</p>', true, ${admin.id}) returning id`;
  return { admin, id: r.id };
}

describe("POST /api/admin/email: send with messages going out (sendCampaign mocked)", () => {
  it("all sent: status sent, counts stored, ok flash 'Sent to 2 people.'", async () => {
    const { admin, id } = await twoRecipients();
    send.result = { sent: 2, failed: 0 };
    expect(await post({ action: "send", id, confirm: "on", count: "2" })).toBe(`/admin/email/${id}`);
    expect(send.calls).toEqual([id]);
    expect(flash()).toMatchObject({ msg: "Sent to 2 people.", kind: "ok" });
    expect(await campaign(id)).toEqual({ status: "sent", recipients: 2, sent: 2, failed: 0, error: null, sent_by: admin.id });
    expect(await audits()).toEqual([{ channel: "web", action: "sent", detail: "2 recipients: 2 sent, 0 failed" }]);
    // Sent, so a second post doesn't send again.
    await post({ action: "send", id, confirm: "on", count: "2" });
    expect(flash()).toMatchObject({ msg: "This email was already sent.", kind: "error" });
    expect(send.calls).toEqual([id]);
  });

  it("partial failure: status sent, counts and error stored, error flash 'Sent to 1 person. 1 failed.'", async () => {
    const { id } = await twoRecipients();
    send.result = { sent: 1, failed: 1, error: "Some messages failed. Check the mail settings." };
    await post({ action: "send", id, confirm: "on", count: "2" });
    expect(flash()).toMatchObject({ msg: "Sent to 1 person. 1 failed.", kind: "error" });
    expect(await campaign(id)).toMatchObject({ status: "sent", recipients: 2, sent: 1, failed: 1, error: "Some messages failed. Check the mail settings." });
    expect(await audits()).toEqual([{ channel: "web", action: "sent", detail: "2 recipients: 1 sent, 1 failed" }]);
  });
});
