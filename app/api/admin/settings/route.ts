import { currentMember, EMAIL_RE, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { field, go } from "@/lib/http";
import { notifyAddresses, setSetting } from "@/lib/leads";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { saveQtPricing } from "@/lib/qtPricing";

export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/settings");
  if (!(await sameOrigin())) return go(req, "/admin/settings");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");

  if (action === "notify") {
    const list = field(fd, "emails", 600).split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const bad = list.filter((e) => !EMAIL_RE.test(e));
    if (!list.length || bad.length) {
      await flash(bad.length ? `Not a valid email: ${bad.join(", ")}` : "Enter at least one email address.", "error");
    } else {
      await setSetting("lead_notify_emails", [...new Set(list)].join(", "), admin.id);
      await flash(`New leads will be emailed to ${list.join(", ")}.`);
    }
  } else if (action === "onboarding-add" || action === "onboarding-remove") {
    const { onboardingEmails } = await import("@/lib/onboardingPdf");
    const email = field(fd, "email", 160).trim().toLowerCase();
    const cur = await onboardingEmails();
    if (action === "onboarding-add") {
      if (!EMAIL_RE.test(email)) await flash(`Not a valid email: ${email || "(blank)"}`, "error");
      else if (cur.includes(email)) await flash(`${email} is already on the list.`, "error");
      else { await setSetting("onboarding_emails", [...cur, email].join(", "), admin.id); await flash(`${email} will get the onboarding and shipping PDF for each order.`); }
    } else {
      const next = cur.filter((e) => e !== email);
      if (!next.length) await flash("Add another address before removing the last one.", "error");
      else { await setSetting("onboarding_emails", next.join(", "), admin.id); await flash(`${email} removed.`); }
    }
  } else if (action === "pricing") {
    const dollars = (k: string) => Math.round(Number(field(fd, k, 12).replace(/[$,\s]/g, "")) * 100);
    const p = {
      shippingCents: dollars("shipping"),
      shipping2DayCents: dollars("shipping2"),
      shippingGroundCents: dollars("shippingGround"),
      proctorNonObservedCents: dollars("proctorNon"),
      proctorObservedCents: dollars("proctorObs"),
    };
    const bad = Object.values(p).some((v) => !Number.isFinite(v) || v < 0);
    if (bad) await flash("Check the prices: every field needs a number of 0 or more.", "error");
    else {
      await saveQtPricing(p, admin.id);
      await flash("Quick Test pricing saved.");
    }
  } else if (action === "test") {
    const to = await notifyAddresses();
    const ok = await sendMail(to, "Test: Labb website lead notification",
      emailLayout("Test notification", `<p>This is a test from the labb.com admin area, sent by ${esc(admin.name)}. New website leads will arrive at this address.</p>`),
      `This is a test from the labb.com admin area, sent by ${esc(admin.name)}.`);
    await flash(ok ? `Test email sent to ${to.join(", ")}.` : "The test email could not be sent. Check the email settings on Render.", ok ? "ok" : "error");
  }
  return go(req, "/admin/settings");
}
