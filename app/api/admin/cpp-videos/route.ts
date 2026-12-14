import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { parseVimeo } from "@/lib/cppVideos";

// Labb admins add, edit, publish and remove CPP videos (Vimeo links).
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/cpp-videos");
  if (!(await sameOrigin())) return go(req, "/admin/cpp-videos");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const id = field(fd, "id", 20);
  const back = "/admin/cpp-videos";
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const db = sql();

  if (action === "add" || action === "edit") {
    const v = parseVimeo(field(fd, "vimeo", 2000));
    const title = field(fd, "title", 200), description = String(fd.get("description") ?? "").trim().slice(0, 3000);
    const category = field(fd, "category", 80), sort = Math.max(0, Math.min(9999, Number(field(fd, "sort", 6)) || 0));
    const published = fd.get("published") === "1";
    if (!v) { await flash("Paste the Vimeo link for the video (for example https://vimeo.com/123456789).", "error"); return go(req, back); }
    if (!title) { await flash("Give the video a title.", "error"); return go(req, back); }
    if (action === "add") {
      await db`insert into cpp_videos (title, description, category, vimeo_id, vimeo_hash, sort, published, created_by)
        values (${title}, ${description || null}, ${category || null}, ${v.id}, ${v.hash}, ${sort}, ${published}, ${admin.id})`;
      await flash(published ? `"${title}" is published on the CPP Videos tab.` : `"${title}" saved as a draft. Publish it when it's ready.`);
    } else if (/^\d+$/.test(id)) {
      await db`update cpp_videos set title = ${title}, description = ${description || null}, category = ${category || null}, vimeo_id = ${v.id}, vimeo_hash = ${v.hash},
        sort = ${sort}, published = ${published}, updated_at = now() where id = ${id}`;
      await flash(`Saved "${title}".`);
    }
  } else if ((action === "publish" || action === "unpublish") && /^\d+$/.test(id)) {
    const [r] = await db<{ title: string }[]>`update cpp_videos set published = ${action === "publish"}, updated_at = now() where id = ${id} returning title`;
    if (r) await flash(action === "publish" ? `"${r.title}" is published.` : `"${r.title}" is hidden from CPP members.`);
  } else if (action === "delete" && /^\d+$/.test(id)) {
    const [r] = await db<{ title: string }[]>`delete from cpp_videos where id = ${id} returning title`;
    if (r) await flash(`Removed "${r.title}" from labb.com. It's still in your Vimeo account.`);
  }
  return go(req, back);
}
