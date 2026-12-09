import { beforeEach, describe, expect, it, vi } from "vitest";

// A quote in any signed state (signed, paid, scheduled, started, handover_failed) can't be edited by
// staff or by the CPP member who owns it.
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

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import { COOKIE, sign } from "@/lib/session";
import { POST as adminPost } from "@/app/api/admin/sales-quotes/route";
import { POST as memberPost } from "@/app/api/members/sales-quotes/route";
import { makeAdmin, makeLead, makeMember, makeQuote, resetDb } from "./helpers";

const SITE = "https://labb.test";

beforeEach(async () => {
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": "10.1.2.3" });
  scope.cookies = new Map();
});

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

const form = (path: string, body: Record<string, string>) =>
  new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });

const flash = () => JSON.parse(scope.cookies.get("labb_flash") ?? "null") as { msg: string; kind: string } | null;
const titleOf = async (id: string) => (await sql()<{ title: string }[]>`select title from sales_quotes where id = ${id}`)[0].title;

describe("admin quote save on a signed-state quote", () => {
  it.each(["scheduled", "started", "handover_failed"])("leaves a %s quote unchanged", async (status) => {
    await signIn(await makeAdmin());
    const { q } = await makeQuote({ status, title: "Original" });
    const res = await adminPost(form("/api/admin/sales-quotes", { action: "save", quote: String(q.id), title: "Changed" }));
    expect(res.status).toBe(303);
    expect(await titleOf(q.id)).toBe("Original");
    expect(flash()?.msg).toContain("can't be changed");
    expect(flash()?.kind).toBe("error");
  });

  it("still saves a sent quote", async () => {
    await signIn(await makeAdmin());
    const { q } = await makeQuote({ status: "sent", title: "Original" });
    await adminPost(form("/api/admin/sales-quotes", { action: "save", quote: String(q.id), title: "Changed" }));
    expect(await titleOf(q.id)).toBe("Changed");
  });
});

describe("CPP member quote save on a signed-state quote", () => {
  it.each(["scheduled", "started", "handover_failed"])("leaves the member's own %s quote unchanged", async (status) => {
    const m = await makeMember();
    await signIn(m);
    const lead = await makeLead({ segment: "employer" });
    await sql()`update leads set partner_id = ${m.id}, owner = 'partner' where id = ${lead.id}`;
    const { q } = await makeQuote({ status, title: "Original", member_id: m.id, lead_id: lead.id, kind: "employer" });
    const res = await memberPost(form("/api/members/sales-quotes", { action: "save", quote: String(q.id), title: "Changed" }));
    expect(res.status).toBe(303);
    expect(await titleOf(q.id)).toBe("Original");
    expect(flash()?.msg).toContain("can't be changed");
  });
});
