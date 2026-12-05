import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { field, go } from "@/lib/http";
import { webCtx } from "@/lib/admin/context";
import { enrollLearner } from "@/lib/admin/catalog";

// Labb admins enroll someone in a course by hand (invoiced sales, comps, before Stripe is live).
// The enrollment is done by lib/admin/catalog.ts (shared with the MCP tools); this route flashes.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/learners");
  if (!(await sameOrigin())) return go(req, "/admin/learners");
  const fd = await req.formData();
  const r = await enrollLearner(await webCtx(admin), {
    course: field(fd, "course", 60),
    name: field(fd, "name", 120),
    email: field(fd, "email", 160).toLowerCase(),
  });
  if (!r.ok) await setFlash(r.error, "error", undefined, "/admin");
  else {
    // A new or not-yet-set-up account whose email didn't go is an error, with the setup link shown once.
    const d = r.data!;
    await setFlash(r.message, d.invited && !d.emailed ? "error" : "ok", d.setupLink, "/admin");
  }
  return go(req, "/admin/learners");
}
