import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { sql } from "@/lib/db";
import { makeAdmin, makeMember, makeLead, resetDb } from "./helpers";

describe("test helpers", () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await sql().end();
    globalThis.__labbSql = undefined;
  });

  it("points at the local test database", () => {
    expect(new URL(process.env.DATABASE_URL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
    expect(process.env.SESSION_SECRET).toHaveLength(40);
    expect(process.env.SENDGRID_API_KEY).toBeUndefined();
    expect(process.env.RESEND_API_KEY).toBeUndefined();
    expect(process.env.SMTP_PASS).toBeUndefined();
  });

  it("makes admins, members and leads", async () => {
    const admin = await makeAdmin({ name: "Ada Admin" });
    expect(admin).toMatchObject({ role: "admin", status: "active", name: "Ada Admin" });
    const member = await makeMember({ status: "invited" });
    expect(member).toMatchObject({ role: "member", status: "invited" });
    const lead = await makeLead({ segment: "clinic", utm: { source: "test" } });
    expect(lead.segment).toBe("clinic");
    expect(lead.utm).toEqual({ source: "test" });
  });

  it("resetDb empties tables and restarts identities", async () => {
    await makeLead();
    await resetDb();
    const [{ n }] = await sql()`select count(*)::int as n from leads`;
    expect(n).toBe(0);
    const lead = await makeLead();
    expect(String(lead.id)).toBe("1");
    const [{ m }] = await sql()`select count(*)::int as m from schema_migrations`;
    expect(m).toBeGreaterThanOrEqual(18);
  });
});
