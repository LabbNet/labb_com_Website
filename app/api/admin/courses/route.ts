import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { getCourse, type CourseStatus, type CourseType } from "@/lib/courses";
import { field, go } from "@/lib/http";
import { webCtx } from "@/lib/admin/context";
import { updateCourse } from "@/lib/admin/catalog";

// Admin edits to a course's catalog listing: name, overview, price, pages, CPP access and status.
// The checks and the save are in lib/admin/catalog.ts (shared with the MCP tools); this route reads
// the form (a number it can't read is passed as NaN), flashes and redirects.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/courses");
  if (!(await sameOrigin())) return go(req, "/admin/courses");
  const fd = await req.formData();
  const c = await getCourse(field(fd, "slug", 60));
  if (!c) return go(req, "/admin/courses");
  const back = `/admin/courses#${c.slug}`;

  const priceRaw = field(fd, "price", 20).replace(/[$,\s]/g, "");
  const pagesRaw = field(fd, "pages", 6);
  const sortRaw = field(fd, "sort", 6) || String(c.sort);
  const discRaw = fd.has("cpp_discount") ? field(fd, "cpp_discount", 4) || "0" : String(c.cppDiscountPct);

  const r = await updateCourse(await webCtx(admin), c.slug, {
    title: field(fd, "title", 160),
    short: field(fd, "short", 80),
    type: field(fd, "type", 20) as CourseType,
    status: field(fd, "status", 10) as CourseStatus,
    overview: field(fd, "overview", 600),
    forWho: field(fd, "for_who", 200),
    priceCents: priceRaw === "" ? null : /^\d+(\.\d{1,2})?$/.test(priceRaw) ? Math.round(Number(priceRaw) * 100) : NaN,
    pages: pagesRaw === "" ? null : /^\d{1,5}$/.test(pagesRaw) && Number(pagesRaw) > 0 ? Number(pagesRaw) : NaN,
    sort: /^-?\d{1,5}$/.test(sortRaw) ? Number(sortRaw) : NaN,
    cppIncluded: fd.get("cpp_included") === "on",
    cppDiscountPct: /^\d{1,3}$/.test(discRaw) && Number(discRaw) <= 100 ? Number(discRaw) : NaN,
  });
  await (r.ok ? setFlash(r.message, "ok", undefined, "/admin") : setFlash(r.error, "error", undefined, "/admin"));
  return go(req, back);
}
