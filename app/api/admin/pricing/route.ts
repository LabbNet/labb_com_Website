import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { isPriceCategory, isProductPath, parseCents, PRICE_FIELDS } from "@/lib/cppPricing";
import { webCtx } from "@/lib/admin/context";
import { deletePriceItem, savePriceItem } from "@/lib/admin/catalog";

// Admin add, edit and delete for the CPP member price list. The writes are in lib/admin/catalog.ts
// (shared with the MCP tools); this route reads the form, flashes and redirects.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/pricing");
  if (!(await sameOrigin())) return go(req, "/admin/pricing");
  const fd = await req.formData();
  const action = field(fd, "action", 10);
  const id = field(fd, "id", 20);
  const ctx = await webCtx(admin);
  const category = field(fd, "category", 20);
  const back = `/admin/pricing${isPriceCategory(category) ? `#${category}` : ""}`;

  if (action === "bg-update") {
    // Background check prices (web only; not part of the MCP price list tools).
    const db = sql();
    const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
    const cost = parseCents(field(fd, "cost", 20));
    if (!/^\d+$/.test(id) || cost == null) {
      await flash("Enter the cost as a number, for example 8.95.", "error");
      return go(req, "/admin/pricing?tab=background");
    }
    const [r] = await db<{ name: string }[]>`update cpp_background_prices set cost_cents = ${cost}, active = ${fd.get("active") !== "no"},
      updated_at = now(), updated_by = ${admin.id} where id = ${id} returning name`;
    if (r) await flash(`Saved ${r.name}.`);
    return go(req, "/admin/pricing?tab=background");
  }

  if (action === "delete") {
    // A bad or missing id flashes nothing, as before.
    if (/^\d+$/.test(id)) {
      const r = await deletePriceItem(ctx, id);
      if (r.ok) await setFlash(r.message, "ok", undefined, "/admin");
    }
    return go(req, back);
  }

  // A price that isn't a number is passed as NaN, which the service refuses.
  const [sl1, sl1m, sl3, sl3m, online] = PRICE_FIELDS.map((f) => parseCents(field(fd, f.form, 20))).map((v) => (v === undefined ? NaN : v));
  const r = await savePriceItem(ctx, {
    ...(action === "update" && /^\d+$/.test(id) ? { id } : {}),
    category,
    name: field(fd, "name", 160),
    sku: field(fd, "sku", 60) || null,
    description: field(fd, "description", 600) || null,
    unit: field(fd, "unit", 60) || null,
    sl1Cents: sl1,
    sl1MsrpCents: sl1m,
    sl3Cents: sl3,
    sl3MsrpCents: sl3m,
    onlineCents: online,
    productPath: isProductPath(field(fd, "product_path", 120)) ? field(fd, "product_path", 120) : null,
    notes: field(fd, "notes", 300) || null,
    sort: Number(field(fd, "sort", 5)) || 100,
    active: fd.get("active") !== "no",
  });
  await (r.ok ? setFlash(r.message, "ok", undefined, "/admin") : setFlash(r.error, "error", undefined, "/admin"));
  return go(req, back);
}
