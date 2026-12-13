import { beforeEach, describe, expect, it, vi } from "vitest";

// Reads schedule: who can schedule whom, the superadmin's "Request a shift" (it used to fail because the
// superadmin isn't on the read team), and super read admins assigning a block of time to one reader.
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
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
}));
const mail = vi.hoisted(() => ({ sendMail: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/mail", async (orig) => ({ ...(await orig<object>()), sendMail: mail.sendMail }));

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import { COOKIE, sign } from "@/lib/session";
import { blockShifts } from "@/lib/readsBlocks";
import { POST } from "@/app/api/reads/route";
import { makeAdmin, resetDb } from "./helpers";

const SITE = "https://labb.test";
beforeEach(async () => {
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE });
  scope.cookies = new Map();
  mail.sendMail.mockClear();
});

async function person(read: { read_role?: "reader" | "super" | null; approver?: boolean; superadmin?: boolean }) {
  const m = await makeAdmin();
  await sql()`update members set read_role = ${read.read_role ?? null}, read_approver = ${read.approver ?? false}, superadmin = ${read.superadmin ?? false} where id = ${m.id}`;
  return m;
}
async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}
async function post(body: Record<string, string | string[]>) {
  const fd = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) for (const x of [v].flat()) fd.append(k, x);
  const res = await POST(new Request(`${SITE}/api/reads`, { method: "POST", headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded" }, body: fd }));
  const flash = scope.cookies.get("labb_flash");
  return { status: res.status, flash: flash ? (JSON.parse(flash) as { msg: string; kind: string }) : null };
}
const shiftsOf = (id: string) => sql()<{ status: string; starts_at: Date; ends_at: Date; requested_by: string }[]>`
  select status, starts_at, ends_at, requested_by from read_shifts where member_id = ${id} and not auto_night order by starts_at`;

describe("blockShifts", () => {
  it("makes one shift per chosen weekday, in Eastern time, across a daylight saving change", () => {
    // 2027-03-14 is the spring-forward Sunday. Mon to Fri, 8 AM to 5 PM, March 8 to 19.
    const r = blockShifts({ from: "2027-03-08", to: "2027-03-19", days: [0, 1, 2, 3, 4], start: "08:00", end: "17:00" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.shifts).toHaveLength(10);
    expect(r.shifts[0].s.toISOString()).toBe("2027-03-08T13:00:00.000Z"); // EST
    expect(r.shifts[5].s.toISOString()).toBe("2027-03-15T12:00:00.000Z"); // EDT
    expect(r.shifts.every((x) => x.e.getTime() - x.s.getTime() === 9 * 3600_000)).toBe(true);
  });

  it("runs past midnight when the end is before the start", () => {
    const r = blockShifts({ from: "2027-01-04", to: "2027-01-04", days: [0], start: "21:00", end: "07:00" });
    expect(r.ok && r.shifts[0].e.getTime() - r.shifts[0].s.getTime()).toBe(10 * 3600_000);
  });

  it("explains bad input", () => {
    expect(blockShifts({ from: "2027-01-10", to: "2027-01-01", days: [0], start: "08:00", end: "17:00" })).toMatchObject({ ok: false });
    expect(blockShifts({ from: "2027-01-01", to: "2027-12-31", days: [0], start: "08:00", end: "17:00" })).toMatchObject({ ok: false });
    expect(blockShifts({ from: "2027-01-01", to: "2027-01-05", days: [], start: "08:00", end: "17:00" })).toMatchObject({ ok: false });
    // Jan 2 and 3, 2027 are a Saturday and Sunday; asking for Mondays only finds nothing.
    expect(blockShifts({ from: "2027-01-02", to: "2027-01-03", days: [0], start: "08:00", end: "17:00" })).toMatchObject({ ok: false });
  });
});

describe("scheduling a shift", () => {
  it("lets the superadmin, who isn't on the read team, schedule a reader (this used to fail)", async () => {
    const james = await person({ superadmin: true });
    const reader = await person({ read_role: "reader" });
    await signIn(james);
    const r = await post({ action: "add", member: reader.id, date: "2027-02-01", start: "08:00", end: "17:00" });
    expect(r.status).toBe(303);
    expect(r.flash?.kind).toBe("ok");
    const s = await shiftsOf(reader.id);
    expect(s).toHaveLength(1);
    expect(s[0].status).toBe("approved");
    expect(mail.sendMail).toHaveBeenCalledTimes(1); // the reader is told
  });

  it("a super read admin schedules another reader directly, night hours included", async () => {
    const angela = await person({ read_role: "super" });
    const reader = await person({ read_role: "reader" });
    await signIn(angela);
    const r = await post({ action: "add", member: reader.id, date: "2027-02-01", start: "22:00", end: "06:00" });
    expect(r.flash?.kind).toBe("ok");
    expect((await shiftsOf(reader.id))[0]?.status).toBe("approved");
  });

  it("a read admin's request still waits for approval and can't be for someone else", async () => {
    await person({ read_role: "super", approver: true });
    const reader = await person({ read_role: "reader" });
    const other = await person({ read_role: "reader" });
    await signIn(reader);
    const r = await post({ action: "add", member: other.id, date: "2027-02-01", start: "08:00", end: "17:00" });
    expect(r.flash?.kind).toBe("ok");
    expect(await shiftsOf(other.id)).toHaveLength(0);
    expect((await shiftsOf(reader.id))[0]?.status).toBe("requested");
  });
});

describe("assigning a block of time", () => {
  it("adds approved shifts on the chosen days, skips days already covered, and emails the reader once", async () => {
    const angela = await person({ read_role: "super" });
    const reader = await person({ read_role: "reader" });
    await signIn(angela);
    await post({ action: "add", member: reader.id, date: "2027-02-03", start: "09:00", end: "12:00" }); // Wednesday
    mail.sendMail.mockClear();
    const r = await post({ action: "assign", member: reader.id, from: "2027-02-01", to: "2027-02-14", days: ["0", "2", "4"], start: "08:00", end: "17:00", note: "Coverage" });
    expect(r.flash?.msg).toContain("5 shifts scheduled, 1 skipped");
    const s = await shiftsOf(reader.id);
    expect(s).toHaveLength(6);
    expect(s.every((x) => x.status === "approved" && x.requested_by === angela.id)).toBe(true);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });

  it("is only for super read admins", async () => {
    const reader = await person({ read_role: "reader" });
    await signIn(reader);
    await post({ action: "assign", member: reader.id, from: "2027-02-01", to: "2027-02-05", days: ["0"], start: "08:00", end: "17:00" });
    expect(await shiftsOf(reader.id)).toHaveLength(0);
  });

  it("needs a reader to be chosen", async () => {
    const angela = await person({ read_role: "super" });
    await signIn(angela);
    const r = await post({ action: "assign", member: "", from: "2027-02-01", to: "2027-02-05", days: ["0"], start: "08:00", end: "17:00" });
    expect(r.flash?.kind).toBe("error");
    expect(await shiftsOf(angela.id)).toHaveLength(0);
  });
});

describe("removing a block of time", () => {
  it("removes one reader's shifts that overlap the block, leaves others, and tells the reader", async () => {
    const angela = await person({ read_role: "super" });
    const pat = await person({ read_role: "reader" });
    const sam = await person({ read_role: "reader" });
    await signIn(angela);
    for (const m of [pat, sam]) await post({ action: "assign", member: m.id, from: "2027-02-01", to: "2027-02-05", days: ["0", "1", "2", "3", "4"], start: "08:00", end: "17:00" });
    mail.sendMail.mockClear();
    const r = await post({ action: "clear", member: pat.id, from: "2027-02-02", to: "2027-02-03", days: ["1", "2"], start: "12:00", end: "13:00" });
    expect(r.flash?.msg).toContain("2 shifts removed");
    expect((await shiftsOf(pat.id)).filter((s) => s.status === "approved")).toHaveLength(3);
    expect((await shiftsOf(sam.id)).filter((s) => s.status === "approved")).toHaveLength(5);
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });

  it("with All readers, whole days, clears everyone's shifts including night hours", async () => {
    const angela = await person({ read_role: "super" });
    const pat = await person({ read_role: "reader" });
    await signIn(angela);
    await post({ action: "add", member: pat.id, date: "2027-02-01", start: "08:00", end: "17:00" });
    await sql()`insert into read_shifts (member_id, starts_at, ends_at, status, auto_night) values (${angela.id}, '2027-02-02T02:00:00Z', '2027-02-02T12:00:00Z', 'approved', true)`;
    const r = await post({ action: "clear", member: "", from: "2027-02-01", to: "2027-02-01", days: ["0"], start: "00:00", end: "00:00" });
    expect(r.flash?.msg).toContain("2 shifts removed");
    const left = await sql()`select 1 from read_shifts where status in ('approved', 'requested')`;
    expect(left).toHaveLength(0);
  });

  it("is only for super read admins", async () => {
    const pat = await person({ read_role: "reader" });
    await sql()`insert into read_shifts (member_id, starts_at, ends_at, status) values (${pat.id}, '2027-02-01T13:00:00Z', '2027-02-01T22:00:00Z', 'approved')`;
    await signIn(pat);
    await post({ action: "clear", member: "", from: "2027-02-01", to: "2027-02-01", days: ["0"], start: "00:00", end: "00:00" });
    expect((await shiftsOf(pat.id))[0].status).toBe("approved");
  });
});
