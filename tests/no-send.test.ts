import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Static guard: no MCP code path, approval executor or shared admin service can send a campaign to an
// audience, start a guidebook sequence, or run any other bulk sender. Only the web email route may reach
// the audience send (lib/admin/campaignSend.ts).
const ROOT = process.cwd();

// Bulk senders by name: the audience send, guidebook sequences (lib/sequences: start, enroll, dispatch,
// catch-up and batch runs) and article posts that go out as newsletters (lib/social).
const SEND =
  /\b(sendCampaign|campaignSend|sendToAudience|startSequence|enrollPeople|dispatchSequences|runLeadCatchUp|runClinicBatchEnroll|runSequenceRestart|campaignOnLead|runPost|dispatchDue)\b/;
// Modules that hold bulk senders. Importing them at all (statically or with import()) is refused.
const SENDER_MODULES = ["lib/sequences", "lib/social", "lib/admin/campaignSend"];
const importsModule = (src: string, mod: string) => {
  const m = mod.replace(/^lib\//, "");
  return new RegExp(`(?:from\\s+|import\\(\\s*)["'](?:@/lib/|(?:\\.\\.?/)+(?:lib/)?)${m.replace(/\//g, "\\/")}["']`).test(src);
};

function files(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [dir];
  return readdirSync(abs).flatMap((n) => files(join(dir, n)));
}
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const isCode = (f: string) => /\.(ts|tsx|js|mjs)$/.test(f);

/** Everything Claude's requests can run: the MCP route and tools, the approvals, and the shared admin services. */
const scanned = () => [
  ...files("lib/mcp").filter(isCode),
  ...files("lib/admin").filter((f) => isCode(f) && relative(".", f) !== "lib/admin/campaignSend.ts"),
  "lib/pending.ts",
  "app/api/mcp/route.ts",
];

/** Resolve an import specifier from `from` to a repo file, or null for packages. */
function resolve(spec: string, from: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = join(dirname(from), spec);
  else return null;
  for (const ext of ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"]) {
    const f = base + ext;
    if (existsSync(join(ROOT, f)) && statSync(join(ROOT, f)).isFile()) return relative(".", f);
  }
  return null;
}

// Main's modules that hold a bulk sender call inside one function only. The walk does not follow that
// module's sender imports, and instead checks that (1) every sender reference in the file sits inside
// that function and (2) no reachable file imports the function. lib/leads deliverLead is the public
// form path (a new lead may start the guidebook campaign); the admin services use other lib/leads helpers.
const GATED: Record<string, string> = { "lib/leads.ts": "deliverLead" };

/** [start, end) of `export async function <name>` up to the next top-level export. */
function fnRange(src: string, name: string): [number, number] {
  const start = src.indexOf(`export async function ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  const next = src.indexOf("\nexport ", start + 1);
  return [start, next < 0 ? src.length : next];
}

/** Every repo module reachable by static or dynamic imports from the entry files (type-only imports skipped). */
function reachable(entries: string[]): Map<string, string> {
  const seen = new Map<string, string>(); // module -> the file that first imported it
  const queue = entries.map((e) => relative(".", e));
  for (const e of queue) seen.set(e, "(entry)");
  while (queue.length) {
    const f = queue.shift()!;
    const src = read(f);
    const specs = [
      ...src.matchAll(/^\s*import\s+(?!type\b)[^"';]*?from\s+["']([^"']+)["']/gm),
      ...src.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
      ...src.matchAll(/^\s*export\s+(?!type\b)[^"';]*?from\s+["']([^"']+)["']/gm),
      ...src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]);
    for (const s of specs) {
      const r = resolve(s, f);
      if (r && GATED[f] && SENDER_MODULES.some((m) => r === `${m}.ts`)) continue; // checked in the gated test
      if (r && !seen.has(r)) {
        seen.set(r, f);
        queue.push(r);
      }
    }
  }
  return seen;
}

describe("no audience send outside the web email route", () => {
  it("the patterns catch every bulk sender and not the single test send", () => {
    expect(read("app/api/admin/email/route.ts")).toMatch(SEND);
    expect("sendCampaignTest(ctx, id, to)").not.toMatch(SEND);
    expect("sendTestStep(slug, step, to)").not.toMatch(SEND);
    for (const name of ["sendCampaign", "sendToAudience", "startSequence", "enrollPeople", "dispatchSequences", "runLeadCatchUp", "runClinicBatchEnroll", "runSequenceRestart", "campaignOnLead", "runPost", "dispatchDue"]) {
      expect(`import { ${name} } from "x"`, name).toMatch(SEND);
    }
    expect(importsModule('import { sequenceName } from "@/lib/sequences";', "lib/sequences")).toBe(true);
    expect(importsModule('const s = await import("@/lib/social");', "lib/social")).toBe(true);
    expect(importsModule('import { x } from "../sequences";', "lib/sequences")).toBe(true);
    expect(importsModule('import { sendToAudience } from "@/lib/admin/campaignSend";', "lib/admin/campaignSend")).toBe(true);
    expect(importsModule('import { x } from "@/lib/sequencesHelper";', "lib/sequences")).toBe(false);
    expect(importsModule('import { x } from "@/lib/seqRender";', "lib/sequences")).toBe(false);
  });

  it("lib/mcp/**, lib/admin/** (except campaignSend), lib/pending.ts and the MCP route never mention a bulk sender", () => {
    const list = scanned();
    for (const f of ["lib/admin/campaigns.ts", "lib/admin/members.ts", "lib/admin/leads.ts", "lib/admin/executors.ts", "lib/mcp/server.ts"]) {
      expect(list, f).toContain(f);
    }
    for (const f of list) expect(existsSync(join(ROOT, f)), f).toBe(true);
    expect(list.filter((f) => SEND.test(read(f)))).toEqual([]);
    expect(list.flatMap((f) => SENDER_MODULES.filter((m) => importsModule(read(f), m)).map((m) => `${f} -> ${m}`))).toEqual([]);
  });

  it("nothing those files import, directly or through other modules, reaches lib/sequences, lib/social or campaignSend", () => {
    const seen = reachable(scanned());
    // Sanity: the walk follows imports (campaigns -> broadcast, leads -> lib/leads).
    expect(seen.has("lib/broadcast.ts")).toBe(true);
    expect(seen.has("lib/leads.ts")).toBe(true);
    const hits = SENDER_MODULES.map((m) => `${m}.ts`).filter((m) => seen.has(m)).map((m) => `${m} (imported by ${seen.get(m)})`);
    expect(hits).toEqual([]);
    // lib/broadcast defines sendCampaign; no reachable module other than it (or a gated one) may name a bulk sender.
    const naming = [...seen.keys()].filter((f) => f !== "lib/broadcast.ts" && !GATED[f] && SEND.test(read(f)));
    expect(naming).toEqual([]);
  });

  it("a gated module (lib/leads) reaches a bulk sender only inside its gated function, which nothing reachable imports", () => {
    const seen = reachable(scanned());
    for (const [mod, fn] of Object.entries(GATED)) {
      const src = read(mod);
      const [a, b] = fnRange(src, fn);
      const refs = [...src.matchAll(new RegExp(SEND.source, "g"))].map((m) => m.index!);
      const modRefs = SENDER_MODULES.flatMap((m) => [...src.matchAll(new RegExp(`["']@/${m}["']`, "g"))].map((x) => x.index!));
      expect(refs.length + modRefs.length, mod).toBeGreaterThan(0);
      for (const i of [...refs, ...modRefs]) expect(i >= a && i < b, `${mod} sender reference at ${i} outside ${fn}`).toBe(true);
      const importers = [...seen.keys()].filter((f) => f !== mod && new RegExp(`\\b${fn}\\b`).test(read(f)));
      expect(importers, `${fn} reachable`).toEqual([]);
    }
  });

  it("lib/admin/campaignSend.ts is imported only by app/api/admin/email/route.ts", () => {
    const all = [...files("app"), ...files("lib"), ...files("components")].filter(isCode);
    const importers = all.filter((f) => /from\s+["'][^"']*admin\/campaignSend["']|import\(["'][^"']*admin\/campaignSend["']\)/.test(read(f)));
    expect(importers.map((f) => relative(".", f))).toEqual(["app/api/admin/email/route.ts"]);
  });
});
