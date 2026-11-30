import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { field, go } from "@/lib/http";
import { setSetting } from "@/lib/leads";
import { CAMPAIGN_AUTO_KEY, enrollCampaign } from "@/lib/sequences";

// Employer guidebook campaign controls: automatic start for new employer leads, and adding existing leads.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/sequences");
  if (!(await sameOrigin())) return go(req, "/admin/sequences");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  if (action === "auto") {
    const on = field(fd, "on", 4) === "on";
    await setSetting(CAMPAIGN_AUTO_KEY, on ? "on" : "off", admin.id);
    await flash(on ? "The employer guidebook campaign now starts automatically for new employer leads." : "Automatic start is off. New employer leads won't get the campaign unless you start it.");
  } else if (action === "enroll") {
    const ids = fd.getAll("ids").map(String).filter((x) => /^\d+$/.test(x));
    if (fd.get("confirm") !== "1" || !ids.length) await flash("Select at least one lead and check the box to confirm.", "error");
    else {
      const n = await enrollCampaign(ids, { id: admin.id, name: admin.name, email: admin.email, clinic: null, role: admin.role });
      await flash(`Started the employer guidebook campaign for ${n} ${n === 1 ? "lead" : "leads"}. The first emails go out within a few minutes.`);
    }
  }
  return go(req, "/admin/sequences");
}
