import { revalidatePath } from "next/cache";
import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { FAQ_SECTIONS } from "@/lib/faqs";
import { field, go } from "@/lib/http";

// FAQ edits (Labb admins): add, save, delete.
export async function POST(req: Request) {
  const me = await currentMember();
  if (!me || me.role !== "admin") return go(req, "/admin-login");
  if (!(await sameOrigin())) return go(req, "/admin/faq");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const id = Number(field(fd, "id", 12)) || 0;
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const db = sql();
  const section = FAQ_SECTIONS.some(([k]) => k === field(fd, "section", 40)) ? field(fd, "section", 40) : "about";
  const question = field(fd, "question", 300).replace(/\s+/g, " ").trim();
  const answer = String(fd.get("answer") ?? "").slice(0, 4000).replace(/\r\n/g, "\n").replace(/—/g, ", ").trim();
  const sort = Math.max(0, Math.min(100000, Number(field(fd, "sort", 8)) || 0));
  const published = fd.get("published") === "1";

  if (action === "delete" && id) {
    await db`delete from site_faqs where id = ${id}`;
    await flash("Question deleted.");
  } else if (action === "save" || action === "add") {
    if (question.length < 5 || answer.length < 5) { await flash("Enter a question and an answer.", "error"); return go(req, "/admin/faq"); }
    if (action === "add") {
      const [m] = await db<{ n: number }[]>`select coalesce(max(sort), 0)::int + 10 as n from site_faqs where section = ${section}`;
      await db`insert into site_faqs (section, question, answer, sort, published) values (${section}, ${question}, ${answer}, ${sort || m.n}, ${published})`;
      await flash("Question added.");
    } else if (id) {
      await db`update site_faqs set section = ${section}, question = ${question}, answer = ${answer}, sort = ${sort}, published = ${published}, updated_at = now() where id = ${id}`;
      await flash("Saved.");
    }
  }
  revalidatePath("/faq");
  return go(req, `/admin/faq${id && action === "save" ? `#q${id}` : ""}`);
}
