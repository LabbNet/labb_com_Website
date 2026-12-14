import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import type { AdminCtx } from "@/lib/admin/context";
import {
  addLeadNote,
  getLead,
  leadExecutors,
  passLead,
  returnLead,
  searchLeads,
  setLeadArchived,
  setLeadSegment,
  setLeadStatus,
} from "@/lib/admin/leads";
import { findLeads } from "@/lib/leadQuery";
import { decidePending, proposeAction, registerExecutor, type Executor } from "@/lib/pending";
import { makeAdmin, makeLead, makeMember, resetDb } from "./helpers";

beforeEach(resetDb);

const claude = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });
const web = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "web", ip: "10.0.0.1" });

const events = (leadId: string) =>
  sql()<{ event: string; detail: string | null; actor_id: string | null; actor_name: string }[]>`
    select event, detail, actor_id, actor_name from lead_events where lead_id = ${leadId} order by id`;
const audits = () =>
  sql()<{ actor_id: string; actor_name: string; channel: string; entity: string; entity_id: string; action: string; detail: string | null }[]>`
    select actor_id, actor_name, channel, entity, entity_id, action, detail from admin_events order by id`;
const leadRow = async (id: string) => (await sql()<Record<string, unknown>[]>`select * from leads where id = ${id}`)[0];

async function partner(over: { name?: string; clinic?: string | null; email?: string } = {}) {
  const p = await makeMember({ name: over.name ?? "Pat Lee", email: over.email });
  if (over.clinic !== null) await sql()`update members set clinic = ${over.clinic ?? "Clinic X"} where id = ${p.id}`;
  return p;
}

async function setup() {
  const admin = await makeAdmin({ name: "Ann Admin" });
  const lead = await makeLead({ first_name: "Jane", last_name: "Doe", company: "Acme", status: "new", segment: "employer" });
  return { admin, lead };
}

describe("setLeadStatus", () => {
  it("writes 'New to Contacted' with the (via Claude) actor and one claude audit row", async () => {
    const { admin, lead } = await setup();
    const r = await setLeadStatus(claude(admin), lead.id, "contacted");
    expect(r).toEqual({ ok: true, message: "Status set to Contacted." });
    expect((await leadRow(lead.id)).status).toBe("contacted");
    expect(await events(lead.id)).toEqual([{ event: "status", detail: "New to Contacted", actor_id: admin.id, actor_name: "Ann Admin (via Claude)" }]);
    expect(await audits()).toEqual([
      { actor_id: admin.id, actor_name: "Ann Admin", channel: "claude", entity: "lead", entity_id: lead.id, action: "status", detail: "New to Contacted" },
    ]);
  });

  it("refuses an invalid status and a missing lead, writing nothing", async () => {
    const { admin, lead } = await setup();
    const bad = await setLeadStatus(claude(admin), lead.id, "bogus");
    expect(bad.ok).toBe(false);
    expect(await setLeadStatus(claude(admin), "999999", "won")).toEqual({ ok: false, error: "Lead not found." });
    expect(await setLeadStatus(claude(admin), "not-a-number", "won")).toEqual({ ok: false, error: "Lead not found." });
    expect(await events(lead.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("an unchanged status is ok with no write", async () => {
    const { admin, lead } = await setup();
    expect(await setLeadStatus(claude(admin), lead.id, "new")).toEqual({ ok: true, message: "Status is already New." });
    expect(await events(lead.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });
});

describe("addLeadNote", () => {
  it("trims, logs and audits; refuses empty and over 4000", async () => {
    const { admin, lead } = await setup();
    expect((await addLeadNote(claude(admin), lead.id, "   ")).ok).toBe(false);
    expect((await addLeadNote(claude(admin), lead.id, "y".repeat(4001))).ok).toBe(false);
    expect(await addLeadNote(claude(admin), lead.id, "  Sent pricing.  ")).toEqual({ ok: true, message: "Note saved." });
    expect(await events(lead.id)).toEqual([{ event: "note", detail: "Sent pricing.", actor_id: admin.id, actor_name: "Ann Admin (via Claude)" }]);
    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ channel: "claude", entity: "lead", entity_id: lead.id, action: "note" });
  });

  it("accepts exactly 4000 chars", async () => {
    const { admin, lead } = await setup();
    expect((await addLeadNote(claude(admin), lead.id, "z".repeat(4000))).ok).toBe(true);
  });
});

describe("setLeadSegment", () => {
  it("changes segment with 'Employer to TPA' detail; invalid fails", async () => {
    const { admin, lead } = await setup();
    expect((await setLeadSegment(claude(admin), lead.id, "nope")).ok).toBe(false);
    expect(await setLeadSegment(claude(admin), lead.id, "tpa")).toEqual({ ok: true, message: "Segment changed to TPA." });
    expect(await events(lead.id)).toEqual([{ event: "segment", detail: "Employer to TPA", actor_id: admin.id, actor_name: "Ann Admin (via Claude)" }]);
    expect((await audits()).map((x) => x.action)).toEqual(["segment"]);
  });
});

describe("passLead", () => {
  it("refuses a disabled member", async () => {
    const { admin, lead } = await setup();
    const p = await makeMember({ status: "disabled" });
    expect(await passLead(claude(admin), lead.id, p.id)).toEqual({ ok: false, error: "Choose an active CPP member." });
    expect(await passLead(claude(admin), lead.id, "")).toEqual({ ok: false, error: "Choose an active CPP member." });
    expect(await passLead(claude(admin), lead.id, "not-a-uuid")).toEqual({ ok: false, error: "Choose an active CPP member." });
    expect((await leadRow(lead.id)).owner).toBe("labb");
    expect(await audits()).toEqual([]);
  });

  it("sets owner partner, logs passed and partner_emailed, emailed false with no mail env", async () => {
    const { admin, lead } = await setup();
    const p = await partner({ email: "pat@clinic.example.test" });
    const r = await passLead(claude(admin), lead.id, p.id);
    expect(r).toEqual({
      ok: true,
      message: "Lead passed to Clinic X (Pat Lee). Email isn't set up, so let them know it's in their CPP login.",
      data: { emailed: false },
    });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "partner", partner_id: p.id, passed_by: admin.id });
    expect(await events(lead.id)).toEqual([
      { event: "passed", detail: "Clinic X (Pat Lee)", actor_id: admin.id, actor_name: "Ann Admin (via Claude)" },
      { event: "partner_emailed", detail: "Email not sent to pat@clinic.example.test (email not configured)", actor_id: admin.id, actor_name: "Ann Admin (via Claude)" },
    ]);
    expect(await audits()).toEqual([
      { actor_id: admin.id, actor_name: "Ann Admin", channel: "claude", entity: "lead", entity_id: lead.id, action: "passed", detail: "Clinic X (Pat Lee)" },
    ]);
  });
});

describe("returnLead", () => {
  it("on a Labb-owned lead is ok and changes nothing", async () => {
    const { admin, lead } = await setup();
    const r = await returnLead(claude(admin), lead.id);
    expect(r.ok).toBe(true);
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", partner_id: null });
    expect(await events(lead.id)).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  it("passes a partner lead back to Labb", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await passLead(web(admin), lead.id, p.id);
    expect(await returnLead(claude(admin), lead.id)).toEqual({ ok: true, message: "Lead passed back to Labb." });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", partner_id: null });
    expect((await events(lead.id)).at(-1)).toEqual({ event: "returned", detail: null, actor_id: admin.id, actor_name: "Ann Admin (via Claude)" });
    expect((await audits()).map((a) => [a.channel, a.action])).toEqual([
      ["web", "passed"],
      ["claude", "returned"],
    ]);
  });
});

describe("setLeadArchived", () => {
  it("archives and restores with today's messages", async () => {
    const { admin, lead } = await setup();
    expect(await setLeadArchived(claude(admin), lead.id, true)).toEqual({ ok: true, message: "Lead archived. It stays in the database and can be restored." });
    expect((await leadRow(lead.id)).archived).toBe(true);
    expect(await setLeadArchived(claude(admin), lead.id, false)).toEqual({ ok: true, message: "Lead restored." });
    expect((await events(lead.id)).map((e) => [e.event, e.actor_name])).toEqual([
      ["archived", "Ann Admin (via Claude)"],
      ["unarchived", "Ann Admin (via Claude)"],
    ]);
    expect((await audits()).map((a) => a.action)).toEqual(["archived", "unarchived"]);
  });
});

it("each write adds exactly one admin_events row", async () => {
  const { admin, lead } = await setup();
  const p = await partner();
  const ctx = claude(admin);
  const steps: [string, () => Promise<unknown>][] = [
    ["status", () => setLeadStatus(ctx, lead.id, "qualified")],
    ["note", () => addLeadNote(ctx, lead.id, "hello")],
    ["segment", () => setLeadSegment(ctx, lead.id, "laboratory")],
    ["passed", () => passLead(ctx, lead.id, p.id)],
    ["returned", () => returnLead(ctx, lead.id)],
    ["archived", () => setLeadArchived(ctx, lead.id, true)],
    ["unarchived", () => setLeadArchived(ctx, lead.id, false)],
  ];
  for (const [action, step] of steps) {
    const before = (await audits()).length;
    await step();
    const after = await audits();
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)!.action).toBe(action);
  }
});

describe("searchLeads", () => {
  it("caps limit at 200 (seed 205); default 50; minimum 1", async () => {
    await sql()`
      insert into leads (type, segment, first_name, last_name, email)
      select 'contact', 'other', 'Bulk', 'Lead' || g, 'bulk' || g || '@example.test' from generate_series(1, 205) g`;
    expect(await searchLeads({ limit: 5000 })).toHaveLength(200);
    expect(await searchLeads({})).toHaveLength(50);
    expect(await searchLeads({ limit: 0 })).toHaveLength(1);
    expect(await searchLeads({ limit: Number.NaN })).toHaveLength(50);
    expect(await searchLeads({ limit: 7 })).toHaveLength(7);
  });

  it("filters by created_at date range; a date-only 'to' includes that whole day", async () => {
    const a = await makeLead({ created_at: new Date("2026-01-10T12:00:00Z") });
    const b = await makeLead({ created_at: new Date("2026-02-15T23:30:00Z") });
    const c = await makeLead({ created_at: new Date("2026-03-20T12:00:00Z") });
    const ids = async (s: Parameters<typeof searchLeads>[0]) => (await searchLeads(s)).map((l) => l.id).sort();
    expect(await ids({ from: "2026-02-01", to: "2026-02-28" })).toEqual([b.id]);
    expect(await ids({ from: "2026-02-01" })).toEqual([b.id, c.id].sort());
    expect(await ids({ to: "2026-02-15" })).toEqual([a.id, b.id].sort());
    expect(await ids({ from: "2026-02-15T23:00:00Z", to: "2026-02-15T23:45:00Z" })).toEqual([b.id]);
    // No offset reads as UTC, whatever the machine's time zone.
    expect(await ids({ from: "2026-02-15T23:00", to: "2026-02-15T23:45" })).toEqual([b.id]);
    expect(await ids({ from: "2026-02-15T23:31", to: "2026-02-15T23:45" })).toEqual([]);
  });

  it("refuses a malformed date instead of ignoring it", async () => {
    await expect(searchLeads({ from: "last tuesday" })).rejects.toThrow(/from/);
    await expect(searchLeads({ to: "2026-13-45" })).rejects.toThrow(/to/);
  });

  it("refuses date-times whose fields don't exist (no rollover), and hour 24", async () => {
    for (const bad of ["2026-02-29T00:00:00Z", "2026-02-30T12:00Z", "2026-11-31T00:00:00+05:00", "2026-03-31T24:00:00Z", "2026-03-31T23:60Z", "2026-03-31T12:00:60Z", "2026-02-30", "2026-03-31T14:00+24:00"]) {
      await expect(searchLeads({ from: bad }), bad).rejects.toThrow(/from must be an ISO date/);
    }
  });

  it("accepts real dates at the right instant", async () => {
    const t = (iso: string) => new Date(iso);
    const lead = await makeLead({ created_at: t("2026-03-31T14:00:00Z") });
    const hit = async (from: string, to: string) => (await searchLeads({ from, to })).map((l) => l.id);
    expect(await hit("2026-03-31T14:00", "2026-03-31T14:00")).toEqual([lead.id]);
    expect(await hit("2026-03-31T14:00:01", "2026-03-31T15:00")).toEqual([]);
    // 19:30+05:30 is 14:00Z.
    expect(await hit("2026-03-31T19:30+05:30", "2026-03-31T19:30+05:30")).toEqual([lead.id]);
    // 14:00+05:30 is 08:30Z.
    const early = await makeLead({ created_at: t("2026-03-31T08:30:00Z") });
    expect(await hit("2026-03-31T14:00+05:30", "2026-03-31T14:00+05:30")).toEqual([early.id]);
    // Years 0-99 are real years, not 19xx.
    expect(await searchLeads({ from: "0050-01-01T00:00Z", to: "0050-01-01" })).toEqual([]);
    const leap = await makeLead({ created_at: t("2024-02-29T00:00:00Z") });
    expect(await hit("2024-02-29T00:00:00Z", "2024-02-29T00:00:00Z")).toEqual([leap.id]);
    expect(await hit("2024-02-29", "2024-02-29")).toEqual([leap.id]);
  });

  it("filters by type and by the existing filters", async () => {
    const q = await makeLead({ type: "quick-test", company: "Zebra Labs" });
    await makeLead({ type: "contact" });
    expect((await searchLeads({ type: "quick-test" })).map((l) => l.id)).toEqual([q.id]);
    expect((await searchLeads({ q: "zebra" })).map((l) => l.id)).toEqual([q.id]);
  });

  it("does not return the submitter IP or passed_by", async () => {
    const admin = await makeAdmin();
    const lead = await makeLead({ data: { ip: "203.0.113.9", legalName: "Acme LLC" } });
    await sql()`update leads set passed_by = ${admin.id} where id = ${lead.id}`;
    const [row] = await searchLeads({});
    expect(JSON.stringify(row)).not.toContain("203.0.113.9");
    expect(row).not.toHaveProperty("passed_by");
    expect(row.data).toEqual({ legalName: "Acme LLC" });
  });
});

describe("findLeads (web list)", () => {
  // Main's findLeads now filters by f.type (the web list's form-type filter), so `type` changed from
  // "ignored" to "filters". from/to are still MCP-only (LeadRange) and ignored in the web filter object.
  it("ignores from/to keys in the web filter object; type filters, as main's web list does", async () => {
    const old = await makeLead({ type: "quick-test", created_at: new Date("2020-01-01T00:00:00Z") });
    await makeLead({ type: "contact" });
    expect(await findLeads({ from: "2026-01-01", to: "2026-01-02" } as Record<string, string>)).toHaveLength(2);
    expect((await findLeads({ type: "quick-test" })).map((l) => l.id)).toEqual([old.id]);
  });
});

describe("searchLeads follows the web list (main's findLeads)", () => {
  it("hides not-qualified leads and existing clients by default; status and client bring them back", async () => {
    const open = await makeLead({ company: "Open Co" });
    const nq = await makeLead({ company: "Nope Co", status: "not-qualified" });
    const cl = await makeLead({ company: "Client Co", status: "existing-client" });
    await sql()`update leads set existing_client = true where id = ${cl.id}`;
    const ids = async (s: Parameters<typeof searchLeads>[0]) => (await searchLeads(s)).map((l) => l.id).sort();
    expect(await ids({})).toEqual([open.id]);
    expect(await ids({ status: "not-qualified" })).toEqual([nq.id]);
    expect(await ids({ client: "yes" })).toEqual([cl.id]);
    expect(await ids({ status: "existing-client" })).toEqual([cl.id]);
    expect(await ids({ client: "all" })).toEqual([open.id, cl.id].sort());
    await expect(searchLeads({ client: "maybe" })).rejects.toThrow("client must be");
  });

  it("text search also matches an additional contact's name or email", async () => {
    const a = await makeLead({ company: "Alpha" });
    await makeLead({ company: "Beta" });
    await sql()`insert into lead_contacts (lead_id, first_name, last_name, email) values (${a.id}, 'Quinn', 'Rivers', 'quinn@alpha.example.test')`;
    expect((await searchLeads({ q: "quinn rivers" })).map((l) => l.id)).toEqual([a.id]);
    expect((await searchLeads({ q: "quinn@alpha" })).map((l) => l.id)).toEqual([a.id]);
  });

  it("refuses a type findLeads would silently ignore", async () => {
    await expect(searchLeads({ type: "x1" })).rejects.toThrow("type must be");
    await expect(searchLeads({ type: "a" })).rejects.toThrow("type must be");
  });
});

describe("setLeadStatus: existing client (main's behavior)", () => {
  it("sets existing_client, tags every other lead with the email, marks the CRM person a customer; one audit row", async () => {
    const { admin } = await setup();
    const lead = await makeLead({ email: "Kim@Client.example.test", status: "contacted" });
    const twin = await makeLead({ email: "kim@client.example.test", status: "new" });
    const other = await makeLead({ email: "someone@else.example.test" });
    const r = await setLeadStatus(claude(admin), lead.id, "existing-client");
    expect(r).toEqual({ ok: true, message: "Status set to Existing client." });
    expect(await leadRow(lead.id)).toMatchObject({ status: "existing-client", existing_client: true });
    expect(await leadRow(twin.id)).toMatchObject({ status: "existing-client", existing_client: true });
    expect(await leadRow(other.id)).toMatchObject({ existing_client: false });
    expect(await events(twin.id)).toEqual([
      { event: "existing-client", detail: `Tagged as an existing client along with lead #${lead.id} (same email)`, actor_id: admin.id, actor_name: "Ann Admin (via Claude)" },
    ]);
    expect((await events(lead.id)).map((e) => [e.event, e.detail])).toEqual([["status", "Contacted to Existing client"]]);
    const [p] = await sql()<{ stage: string }[]>`select stage from crm_people where key = 'kim@client.example.test'`;
    expect(p.stage).toBe("customer");
    expect((await audits()).map((a) => [a.entity_id, a.action, a.detail])).toEqual([
      [lead.id, "status", `Contacted to Existing client; also tagged lead #${twin.id} (same email)`],
    ]);
  });

  it("moving off existing-client clears existing_client on that lead only", async () => {
    const { admin } = await setup();
    const lead = await makeLead({ status: "existing-client" });
    await sql()`update leads set existing_client = true where id = ${lead.id}`;
    await setLeadStatus(web(admin), lead.id, "won");
    expect(await leadRow(lead.id)).toMatchObject({ status: "won", existing_client: false });
  });
});

describe("pass and return clear the acceptance (main's behavior)", () => {
  it("pass clears accepted_at, accepted_by and meeting_host; return clears accepted_at and accepted_by", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await sql()`update leads set accepted_at = now(), accepted_by = ${admin.id}, meeting_host = ${admin.id} where id = ${lead.id}`;
    expect((await passLead(claude(admin), lead.id, p.id)).ok).toBe(true);
    expect(await leadRow(lead.id)).toMatchObject({ owner: "partner", accepted_at: null, accepted_by: null, meeting_host: null });
    await sql()`update leads set accepted_at = now(), accepted_by = ${admin.id}, meeting_host = ${admin.id} where id = ${lead.id}`;
    expect((await returnLead(claude(admin), lead.id)).ok).toBe(true);
    // Return leaves meeting_host alone, as main does.
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", accepted_at: null, accepted_by: null, meeting_host: admin.id });
  });
});

describe("getLead", () => {
  it("includes the lead's additional contacts (lead_contacts), oldest first, without lead_id or who added them", async () => {
    const { admin, lead } = await setup();
    await sql()`insert into lead_contacts (lead_id, first_name, last_name, title, email, phone, added_by_name, created_at)
      values (${lead.id}, 'Ola', 'One', 'Ops', 'ola@acme.example.test', '555-0101', 'Ann Admin', now() - interval '1 hour'),
             (${lead.id}, 'Tia', 'Two', null, null, null, 'Ann Admin', now())`;
    void admin;
    const g = await getLead(lead.id);
    expect(g!.contacts.map((c) => [c.first_name, c.email])).toEqual([["Ola", "ola@acme.example.test"], ["Tia", null]]);
    expect(Object.keys(g!.contacts[0]).sort()).toEqual(["created_at", "email", "first_name", "id", "last_name", "phone", "title"]);
  });

  it("returns the lead, its events and quotes, without secrets; null when missing", async () => {
    const { admin, lead } = await setup();
    await sql()`update leads set data = ${sql().json({ ip: "198.51.100.7", signer: "Jane Doe" })} where id = ${lead.id}`;
    await addLeadNote(claude(admin), lead.id, "First call");
    const p = await partner();
    const [q] = await sql()<{ id: string }[]>`
      insert into member_quotes (lead_id, member_id, status, quoted_on, total_cents) values (${lead.id}, ${p.id}, 'draft', '2026-11-01', 12345) returning id`;
    const g = await getLead(lead.id);
    expect(g).not.toBeNull();
    expect(g!.lead.id).toBe(lead.id);
    expect(g!.lead.data).toEqual({ signer: "Jane Doe" });
    expect(g!.lead).not.toHaveProperty("passed_by");
    expect(JSON.stringify(g)).not.toContain("198.51.100.7");
    expect(g!.events.map((e) => [e.event, e.detail, e.actor_name])).toEqual([["note", "First call", "Ann Admin (via Claude)"]]);
    expect(Object.keys(g!.events[0]).sort()).toEqual(["actor_name", "created_at", "detail", "event"]);
    expect(g!.quotes.map((x) => x.id)).toEqual([q.id]);
    expect(await getLead("999999")).toBeNull();
    expect(await getLead("abc")).toBeNull();
  });
});

describe("leadExecutors", () => {
  const passEx = leadExecutors.lead_pass_to_partner;
  const returnEx = leadExecutors.lead_return;

  it("pass: deterministic summary from input and record", async () => {
    const { admin, lead } = await setup();
    const p = await partner({ email: "pat@clinic.example.test" });
    const input = { leadId: lead.id, partnerId: p.id };
    const v1 = await passEx.validate(input, claude(admin));
    const v2 = await passEx.validate(input, claude(admin));
    expect(v1).toEqual({
      ok: true,
      summary: `Pass lead #${lead.id} (Jane Doe, Acme) to Clinic X (Pat Lee, pat@clinic.example.test). Email isn't set up, so they won't be emailed.`,
    });
    expect(v2).toEqual(v1);
  });

  it("pass: refuses missing/archived lead, already-passed lead, inactive CPP or disabled partner, bad input", async () => {
    const { admin, lead } = await setup();
    const ctx = claude(admin);
    const p = await partner();
    const err = async (input: unknown) => {
      const v = await passEx.validate(input, ctx);
      expect(v.ok).toBe(false);
      return v.ok ? "" : v.error;
    };
    await err(null);
    await err({ leadId: lead.id });
    await err({ leadId: "1; drop", partnerId: p.id });
    expect(await err({ leadId: "999999", partnerId: p.id })).toBe("Lead #999999 was not found.");

    await sql()`update members set cpp_status = 'inactive' where id = ${p.id}`;
    expect(await err({ leadId: lead.id, partnerId: p.id })).toBe("Choose an active CPP member.");
    await sql()`update members set cpp_status = 'active', status = 'disabled' where id = ${p.id}`;
    expect(await err({ leadId: lead.id, partnerId: p.id })).toBe("Choose an active CPP member.");
    await sql()`update members set status = 'active' where id = ${p.id}`;

    await sql()`update leads set archived = true where id = ${lead.id}`;
    expect(await err({ leadId: lead.id, partnerId: p.id })).toMatch(/archived/);
    await sql()`update leads set archived = false where id = ${lead.id}`;

    await passLead(ctx, lead.id, p.id);
    expect(await err({ leadId: lead.id, partnerId: p.id })).toMatch(/already passed/);
  });

  it("pass: run passes the lead under the given ctx", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const r = await passEx.run({ leadId: lead.id, partnerId: p.id }, claude(admin));
    expect(r.ok).toBe(true);
    expect((await leadRow(lead.id)).owner).toBe("partner");
    expect((await events(lead.id))[0].actor_name).toBe("Ann Admin (via Claude)");
  });

  it("return: summary names the current partner; refuses Labb-owned or missing", async () => {
    const { admin, lead } = await setup();
    const ctx = claude(admin);
    const p = await partner();
    expect((await returnEx.validate({ leadId: lead.id, partnerId: p.id }, ctx)).ok).toBe(false);
    expect((await returnEx.validate({ leadId: "999999", partnerId: p.id }, ctx)).ok).toBe(false);
    await passLead(ctx, lead.id, p.id);
    expect(await returnEx.validate({ leadId: lead.id, partnerId: p.id }, ctx)).toEqual({
      ok: true,
      summary: `Pass lead #${lead.id} (Jane Doe, Acme) back to Labb from Clinic X (Pat Lee).`,
    });
    const r = await returnEx.run({ leadId: lead.id, partnerId: p.id }, ctx);
    expect(r).toEqual({ ok: true, message: "Lead passed back to Labb." });
  });

  it("return: input must name the current partner", async () => {
    const { admin, lead } = await setup();
    const ctx = claude(admin);
    const p = await partner();
    const other = await partner({ name: "Other One", clinic: "Clinic Y" });
    await passLead(ctx, lead.id, p.id);
    const v = await returnEx.validate({ leadId: lead.id }, ctx);
    expect(v.ok).toBe(false);
    expect(await returnEx.validate({ leadId: lead.id, partnerId: other.id }, ctx)).toEqual({
      ok: false,
      error: `Lead #${lead.id} is with Clinic X (Pat Lee), not the partner given.`,
    });
  });
});

// The approval re-validates, then runs. Anything that changes between those two steps must be caught
// inside run's own transaction, so these wrappers change the DB right after validate passes.
describe("leadExecutors: preconditions are re-checked inside the write", () => {
  const race: { after?: () => Promise<unknown> } = {};
  const wrap = (e: Executor): Executor => ({
    async validate(input, ctx) {
      const v = await e.validate(input, ctx);
      if (race.after) await race.after();
      return v;
    },
    run: (input, ctx) => e.run(input, ctx),
  });
  registerExecutor("t6_race_pass", wrap(leadExecutors.lead_pass_to_partner));
  registerExecutor("t6_race_return", wrap(leadExecutors.lead_return));
  beforeEach(() => void (race.after = undefined));

  const approve = async (tool: string, input: unknown, admin: Member, change: () => Promise<unknown>) => {
    const ctx = claude(admin);
    const proposed = await proposeAction(ctx, tool, input);
    expect(proposed.ok).toBe(true);
    race.after = change;
    return decidePending(proposed.ok ? proposed.data!.id : "", admin, "approve");
  };

  async function nothingWritten(leadId: string) {
    // No lead event at all, so no partner_emailed (the email is only tried after a committed pass).
    expect(await events(leadId)).toEqual([]);
    const a = await audits();
    expect(a.filter((x) => x.entity === "lead")).toEqual([]);
  }

  it("pass: lead archived after validate → run fails, nothing written, no email", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const r = await approve("t6_race_pass", { leadId: lead.id, partnerId: p.id }, admin, () => sql()`update leads set archived = true where id = ${lead.id}`);
    expect(r).toEqual({ ok: false, error: `Lead #${lead.id} is archived. Restore it first.` });
    expect(await leadRow(lead.id)).toMatchObject({ owner: "labb", partner_id: null, passed_by: null });
    await nothingWritten(lead.id);
  });

  it("pass: partner made CPP-inactive after validate → run fails, nothing written", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const r = await approve("t6_race_pass", { leadId: lead.id, partnerId: p.id }, admin, () => sql()`update members set cpp_status = 'inactive' where id = ${p.id}`);
    expect(r).toEqual({ ok: false, error: "Choose an active CPP member." });
    const row = await leadRow(lead.id);
    expect(row).toMatchObject({ owner: "labb", partner_id: null, passed_by: null });
    await nothingWritten(lead.id);
  });

  it("pass: partner disabled after validate → run fails", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const r = await approve("t6_race_pass", { leadId: lead.id, partnerId: p.id }, admin, () => sql()`update members set status = 'disabled' where id = ${p.id}`);
    expect(r).toEqual({ ok: false, error: "Choose an active CPP member." });
    await nothingWritten(lead.id);
  });

  it("pass: lead re-passed to someone else after validate → run fails, keeps the other partner", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const other = await partner({ name: "Other One", clinic: "Clinic Y" });
    const r = await approve("t6_race_pass", { leadId: lead.id, partnerId: p.id }, admin, () =>
      sql()`update leads set owner = 'partner', partner_id = ${other.id} where id = ${lead.id}`);
    expect(r).toEqual({ ok: false, error: `Lead #${lead.id} is already passed to Clinic Y (Other One). Return it to Labb first.` });
    const row = await leadRow(lead.id);
    expect(row).toMatchObject({ owner: "partner", partner_id: other.id });
    await nothingWritten(lead.id);
  });

  it("return: lead archived after validate → run fails", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await sql()`update leads set owner = 'partner', partner_id = ${p.id} where id = ${lead.id}`;
    const r = await approve("t6_race_return", { leadId: lead.id, partnerId: p.id }, admin, () => sql()`update leads set archived = true where id = ${lead.id}`);
    expect(r).toEqual({ ok: false, error: `Lead #${lead.id} is archived. Restore it first.` });
    const row = await leadRow(lead.id);
    expect(row).toMatchObject({ owner: "partner", partner_id: p.id });
    await nothingWritten(lead.id);
  });

  it("return: lead re-passed to another partner after validate → run fails", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    const other = await partner({ name: "Other One", clinic: "Clinic Y" });
    await sql()`update leads set owner = 'partner', partner_id = ${p.id} where id = ${lead.id}`;
    const r = await approve("t6_race_return", { leadId: lead.id, partnerId: p.id }, admin, () =>
      sql()`update leads set partner_id = ${other.id} where id = ${lead.id}`);
    expect(r).toEqual({ ok: false, error: `Lead #${lead.id} is with Clinic Y (Other One), not the partner given.` });
    const row = await leadRow(lead.id);
    expect(row).toMatchObject({ owner: "partner", partner_id: other.id });
    await nothingWritten(lead.id);
  });

  it("return: lead already returned after validate → run fails", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await sql()`update leads set owner = 'partner', partner_id = ${p.id} where id = ${lead.id}`;
    const r = await approve("t6_race_return", { leadId: lead.id, partnerId: p.id }, admin, () =>
      sql()`update leads set owner = 'labb', partner_id = null where id = ${lead.id}`);
    expect(r).toEqual({ ok: false, error: `Lead #${lead.id} is already with Labb.` });
    await nothingWritten(lead.id);
  });

  it("run called directly after a change also refuses (strict mode)", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await sql()`update members set cpp_status = 'inactive' where id = ${p.id}`;
    expect(await leadExecutors.lead_pass_to_partner.run({ leadId: lead.id, partnerId: p.id }, claude(admin))).toEqual({
      ok: false,
      error: "Choose an active CPP member.",
    });
    expect(await leadExecutors.lead_return.run({ leadId: lead.id, partnerId: p.id }, claude(admin))).toEqual({
      ok: false,
      error: `Lead #${lead.id} is already with Labb.`,
    });
    expect(await events(lead.id)).toEqual([]);
  });

  it("the web path is unchanged: passLead without strict still passes to a CPP-inactive member", async () => {
    const { admin, lead } = await setup();
    const p = await partner();
    await sql()`update members set cpp_status = 'inactive' where id = ${p.id}`;
    expect((await passLead(web(admin), lead.id, p.id)).ok).toBe(true);
    expect((await returnLead(web(admin), lead.id)).ok).toBe(true);
    expect(await returnLead(web(admin), lead.id)).toEqual({ ok: true, message: "Lead is already with Labb." });
  });
});
