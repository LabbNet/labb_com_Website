import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { BUDGET_CATEGORIES, FEE_KEY, PUBLISH_KEY } from "@/lib/cppBudget";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { setSetting } from "@/lib/leads";

const cents = (v: string) => { const n = Math.round(Number(v.replace(/[$,\s]/g, "")) * 100); return Number.isFinite(n) && n >= 0 ? n : null; };
const pct = (v: string) => { const n = Number(v.replace(/[%\s]/g, "")); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null; };

// CPP budget actions. Superadmin only.
export async function POST(req: Request) {
  const me = await currentMember();
  if (!me || me.role !== "admin") return go(req, "/login?next=/admin/cpp-budget");
  if (!(await sameOrigin())) return go(req, "/admin/cpp-budget");
  const db = sql();
  const [s] = await db<{ superadmin: boolean }[]>`select superadmin from members where id = ${me.id}`;
  if (!s?.superadmin) return go(req, "/admin/members");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const cat = (v: string) => (BUDGET_CATEGORIES.some(([k]) => k === v) ? v : "other");
  const period = (v: string) => (v === "year" ? "year" : "month");

  if (action === "add" || action === "save") {
    const label = field(fd, "label", 120).trim();
    const amount = cents(field(fd, "amount", 20) || "0");
    const share = pct(field(fd, "share", 10) || "100");
    if (!label || amount === null || share === null) { await flash("Enter a name, an amount and a CPP share between 0 and 100.", "error"); return go(req, "/admin/cpp-budget"); }
    const v = { label, category: cat(field(fd, "category", 20)), amount_cents: amount, period: period(field(fd, "period", 10)), share_pct: share, per_member: fd.get("per_member") === "1" };
    if (action === "add") {
      await db`insert into cpp_budget_items ${db({ ...v, note: null })}`;
      await flash(`${label} added.`);
    } else {
      const id = field(fd, "id", 10);
      if (!/^\d+$/.test(id)) return go(req, "/admin/cpp-budget");
      if (fd.get("remove") === "1") { await db`delete from cpp_budget_items where id = ${id}`; await flash(`${label} deleted.`); }
      else {
        await db`update cpp_budget_items set ${db({ ...v, note: field(fd, "note", 200).trim() || null })}, updated_at = now() where id = ${id}`;
        if (fd.get("toggle") === "1") await db`update cpp_budget_items set active = not active, updated_at = now() where id = ${id}`;
        await flash(`${label} saved.`);
      }
    }
  } else if (action === "fee") {
    const fee = cents(field(fd, "fee", 20));
    if (fee === null) await flash("Enter the monthly fee.", "error");
    else { await setSetting(FEE_KEY, String(fee), me.id); await flash("Member fee saved."); }
  } else if (action === "publish") {
    const on = field(fd, "on", 4) === "on";
    await setSetting(PUBLISH_KEY, on ? "on" : "off", me.id);
    await flash(on ? "Published. CPP members now see the totals on their portal home page." : "Unpublished. Members no longer see the totals.");
  }
  return go(req, "/admin/cpp-budget");
}
