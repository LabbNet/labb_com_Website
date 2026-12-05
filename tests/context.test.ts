import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { audit, fail, leadActor, memberEvent, ok, viaDetail, type AdminCtx } from "@/lib/admin/context";
import { makeAdmin, makeMember, resetDb } from "./helpers";

beforeEach(resetDb);

const ctxFor = (a: { id: string; name: string; email: string }, channel: "web" | "claude", ip: string | null = null): AdminCtx => ({
  actor: { id: a.id, name: a.name, email: a.email },
  channel,
  ip,
});

describe("Result helpers", () => {
  it("ok and fail build the two result shapes", () => {
    expect(ok("Saved.", { id: 1 })).toEqual({ ok: true, message: "Saved.", data: { id: 1 } });
    expect(ok("Saved.")).toEqual({ ok: true, message: "Saved." });
    expect(fail("Nope.")).toEqual({ ok: false, error: "Nope." });
  });
});

describe("leadActor and viaDetail", () => {
  const actor = { id: "00000000-0000-0000-0000-000000000001", name: "Ann Admin", email: "ann@example.test" };

  it("leadActor marks Claude writes", () => {
    expect(leadActor(ctxFor(actor, "claude"))).toEqual({ id: actor.id, name: "Ann Admin (via Claude)" });
    expect(leadActor(ctxFor(actor, "web"))).toEqual({ id: actor.id, name: "Ann Admin" });
  });

  it("viaDetail appends the Claude marker only for Claude", () => {
    expect(viaDetail(ctxFor(actor, "claude"), "emailed")).toBe("emailed (via Claude)");
    expect(viaDetail(ctxFor(actor, "claude"))).toBe("(via Claude)");
    expect(viaDetail(ctxFor(actor, "web"), "emailed")).toBe("emailed");
    expect(viaDetail(ctxFor(actor, "web"))).toBeNull();
    expect(viaDetail(ctxFor(actor, "web"), null)).toBeNull();
  });
});

describe("audit", () => {
  it("inserts one admin_events row with the given channel, entity and action", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    await audit(ctxFor(admin, "claude"), "campaign", "42", "update", "subject changed");
    const rows = await sql()`select * from admin_events`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: admin.id,
      actor_name: "Ann Admin",
      channel: "claude",
      entity: "campaign",
      entity_id: "42",
      action: "update",
      detail: "subject changed",
    });
  });

  it("stores web writes with a null entity id and detail", async () => {
    const admin = await makeAdmin();
    await audit(ctxFor(admin, "web"), "settings", null, "save");
    const rows = await sql()`select channel, entity_id, detail from admin_events`;
    expect(rows).toEqual([{ channel: "web", entity_id: null, detail: null }]);
  });
});

describe("memberEvent", () => {
  it("writes member_events with the actor, ip and the Claude marker", async () => {
    const admin = await makeAdmin();
    const member = await makeMember();
    await memberEvent(ctxFor(admin, "claude", "203.0.113.9"), member.id, "invite_sent", "emailed");
    const rows = await sql()`select member_id, actor_id, event, detail, ip from member_events`;
    expect(rows).toEqual([
      { member_id: member.id, actor_id: admin.id, event: "invite_sent", detail: "emailed (via Claude)", ip: "203.0.113.9" },
    ]);
  });

  it("keeps web detail unchanged", async () => {
    const admin = await makeAdmin();
    const member = await makeMember();
    await memberEvent(ctxFor(admin, "web"), member.id, "disabled");
    const rows = await sql()`select detail, ip from member_events`;
    expect(rows).toEqual([{ detail: null, ip: null }]);
  });
});
