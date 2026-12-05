import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Static guard: no MCP code path, approval executor or shared admin service can send a campaign to an
// audience. Only the web email route may reach the audience send.
const ROOT = process.cwd();
const SEND = /\b(sendCampaign|campaignSend|sendToAudience)\b/;

function files(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [dir];
  return readdirSync(abs).flatMap((n) => files(join(dir, n)));
}
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe("no audience send outside the web email route", () => {
  it("the pattern catches the send and not the single test send", () => {
    expect(read("app/api/admin/email/route.ts")).toMatch(SEND);
    expect("sendCampaignTest(ctx, id, to)").not.toMatch(SEND);
    expect("import { sendCampaign } from").toMatch(SEND);
  });

  it("lib/mcp/** (when present), lib/pending.ts and the shared admin services never mention it", () => {
    const scanned = [
      ...files("lib/mcp"),
      "lib/pending.ts",
      "lib/admin/campaigns.ts",
      "lib/admin/members.ts",
      "lib/admin/leads.ts",
      "lib/admin/context.ts",
      "lib/admin/catalog.ts",
      "lib/admin/executors.ts",
      "lib/admin/reads.ts",
      "app/api/mcp/route.ts",
    ];
    for (const f of scanned) expect(existsSync(join(ROOT, f)), f).toBe(true);
    const hits = scanned.filter((f) => SEND.test(read(f)));
    expect(hits).toEqual([]);
  });

  it("lib/admin/campaignSend.ts is imported only by app/api/admin/email/route.ts", () => {
    const all = [...files("app"), ...files("lib"), ...files("components")].filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
    const importers = all.filter((f) => /from\s+["'][^"']*admin\/campaignSend["']|import\(["'][^"']*admin\/campaignSend["']\)/.test(read(f)));
    expect(importers.map((f) => relative(".", f))).toEqual(["app/api/admin/email/route.ts"]);
  });
});
