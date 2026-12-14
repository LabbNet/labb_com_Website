import { cookies } from "next/headers";
import { currentMember, sameOrigin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { webCtx, type Result } from "@/lib/admin/context";
import { createMember, createResetLink, resendInvite, setMemberDisabled } from "@/lib/admin/members";

// Admin actions on member accounts. Results are shown once on /admin/members via a short-lived flash cookie.
// The work is done by lib/admin/members.ts (shared with the MCP tools); this route parses the form and flashes.
async function flash(msg: string, link?: string, kind: "ok" | "error" = "ok") {
  (await cookies()).set("labb_flash", JSON.stringify({ msg, link, kind }), { httpOnly: true, sameSite: "strict", path: "/admin", maxAge: 120, secure: process.env.NODE_ENV === "production" });
}

// Success → ok flash (with the link, if any); failure → error flash.
async function show(r: Result<{ setupLink?: string; link?: string }>) {
  if (r.ok) await flash(r.message, r.data?.setupLink ?? r.data?.link);
  else await flash(r.error, undefined, "error");
}

export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/members");
  if (!(await sameOrigin())) return go(req, "/admin/members");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const ctx = await webCtx(admin);

  if (action === "create") {
    // The role is always "member": Labb admins are added in Settings -> Admin users (superadmin).
    // A browser that autofills the admin's own sign-in name is ignored; blank builds one from the email.
    let typed = (field(fd, "new_member_username", 40) || "").toLowerCase().trim();
    if (typed && typed === admin.username.toLowerCase()) typed = "";
    await show(
      await createMember(ctx, {
        name: field(fd, "name", 120),
        email: field(fd, "email", 160).toLowerCase(),
        clinic: field(fd, "clinic", 160) || null,
        username: typed,
        cppStart: /^\d{4}-\d{2}-\d{2}$/.test(field(fd, "cpp_start", 10)) ? field(fd, "cpp_start", 10) : null,
      }),
    );
    return go(req, "/admin/members");
  }

  // Admin and reader accounts are not managed here (Settings -> Admin users): they go back to the list.
  const id = field(fd, "id", 40);
  const [m] = await sql()<{ id: string }[]>`select id from members where id = ${id} and role not in ('reader', 'admin')`;
  if (!m) return go(req, "/admin/members");

  if (action === "resend") await show(await resendInvite(ctx, m.id));
  else if (action === "reset") await show(await createResetLink(ctx, m.id));
  else if (action === "disable") await show(await setMemberDisabled(ctx, m.id, true));
  else if (action === "promote" || action === "demote") {
    // Admin access is managed in Settings -> Admin users, by the superadmin.
    await flash("Admin access is managed in Settings, Admin users.", undefined, "error");
  } else if (action === "enable") await show(await setMemberDisabled(ctx, m.id, false));
  return go(req, "/admin/members");
}
