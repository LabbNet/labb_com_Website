import { currentMember, EMAIL_RE, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { setSetting } from "@/lib/leads";
import {
  addStepToRuns, CAMPAIGN_AUTO_KEY, setPaused, enrollPeople, getCustom, nineAmEt, recipientsFor, removeStepFromRuns, retimeStep, sendTestStep, stopSequence,
} from "@/lib/sequences";

// Sequence editor actions: content, sender, timing, test sends, and who gets the sequence.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/sequences");
  if (!(await sameOrigin())) return go(req, "/admin/sequences");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const slug = field(fd, "slug", 60);
  const flash = (m: string, k: "ok" | "error" = "ok") => setFlash(m, k, undefined, "/admin");
  const db = sql();
  const page = (tab = "emails", hash = "") => `/admin/sequences/${encodeURIComponent(slug)}?tab=${tab}${hash}`;
  const by = { id: admin.id, name: admin.name, email: admin.email, clinic: null, role: admin.role };

  if (action === "auto") {
    const on = field(fd, "on", 4) === "on";
    await setSetting(CAMPAIGN_AUTO_KEY, on ? "on" : "off", admin.id);
    await flash(on ? "The employer guidebook campaign now starts automatically for new employer leads." : "Automatic start is off.");
    return go(req, slug ? page("people") : "/admin/sequences");
  }

  if (action === "new") {
    const name = field(fd, "name", 120).trim();
    if (name.length < 3) { await flash("Give the sequence a name.", "error"); return go(req, "/admin/sequences"); }
    let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "sequence";
    if (/^(construction|manufacturing|logistics|healthcare|hospitality|employers|drug-testing|clinic-owners|background)-.*guidebook$/.test(base)) base = `${base}-emails`;
    let s = base;
    for (let i = 2; (await db`select 1 from email_sequences where slug = ${s}`).length; i++) s = `${base}-${i}`;
    const from = field(fd, "from", 80).trim() || "Labb";
    await db`insert into email_sequences (slug, name, from_name, footer_why) values (${s}, ${name}, ${from}, ${"You're receiving this because you contacted Labb about drug testing or screening."})`;
    await db`insert into sequence_steps (sequence, kind, day, subject, body) values (${s}, 'email', 0, ${"Subject of the first email"}, ${"Hi {{first_name}},\n\nWrite the first email here.\n\n{{guidebook_button}}\n\nThe Labb team\ninfo@labb.com"})`;
    await flash(`${name} created. Write the emails, then choose who gets it.`);
    return go(req, `/admin/sequences/${s}`);
  }

  const c = await getCustom(slug);
  if (!c) return go(req, "/admin/sequences");

  if (action === "settings") {
    const name = field(fd, "name", 120).trim(), from = field(fd, "from_name", 80).trim(), reply = field(fd, "reply_to", 160).trim().toLowerCase();
    if (name.length < 3 || !from || !EMAIL_RE.test(reply)) { await flash("Enter a name, a sender name and a valid reply-to email.", "error"); return go(req, page("settings")); }
    await db`update email_sequences set name = ${name}, description = ${field(fd, "description", 400).trim() || null}, from_name = ${from}, reply_to = ${reply},
      footer_why = ${field(fd, "footer_why", 300).trim() || null}, cpp = ${fd.get("cpp") === "on"}, updated_at = now() where slug = ${slug}`;
    await flash("Sequence settings saved.");
    return go(req, page("settings"));
  }

  if (action === "step-save") {
    const id = Number(field(fd, "id", 12));
    const step = c.steps.find((x) => x.id === id);
    if (!step) return go(req, page());
    const day = Math.max(0, Math.min(365, Math.floor(Number(field(fd, "day", 4)) || 0)));
    const subject = field(fd, "subject", 200).trim();
    const body = String(fd.get("body") ?? "").replace(/\r/g, "").slice(0, 20000);
    if (!subject || !body.trim()) { await flash("Each email needs a subject and a message.", "error"); return go(req, page("emails", `#step-${id}`)); }
    await db`update sequence_steps set day = ${step.kind === "email" ? day : 0}, subject = ${subject}, preheader = ${field(fd, "preheader", 200).trim() || null}, body = ${body}, updated_at = now() where id = ${id}`;
    let moved = 0;
    if (step.kind === "email" && day !== step.day) {
      await retimeStep(id);
      [{ n: moved }] = await db<{ n: number }[]>`select count(*)::int as n from sequence_sends where step = ${id} and status = 'queued'`;
    }
    await flash(`Saved.${step.kind === "email" && day !== step.day ? ` Now sent on day ${day}${moved ? `; ${moved} scheduled ${moved === 1 ? "email was" : "emails were"} moved to match` : ""}.` : ""}`);
    return go(req, page("emails", `#step-${id}`));
  }

  if (action === "step-add") {
    const last = Math.max(0, ...c.emails.map((x) => x.day));
    const [row] = await db<{ id: number }[]>`insert into sequence_steps (sequence, kind, day, subject, body) values (${slug}, 'email', ${c.emails.length ? last + 3 : 0}, ${"New email"}, ${"Hi {{first_name}},\n\n\n\nThe Labb team\ninfo@labb.com"}) returning id`;
    await addStepToRuns(row.id);
    await flash("Email added. People already in the sequence get it if its day is still ahead for them.");
    return go(req, page("emails", `#step-${row.id}`));
  }

  if (action === "thanks-add") {
    const kind = field(fd, "kind", 20) === "thanks-quote" ? "thanks-quote" : "thanks-download";
    if (!c.steps.some((x) => x.kind === kind)) await db`insert into sequence_steps (sequence, kind, day, subject, body) values (${slug}, ${kind}, 0, ${kind === "thanks-quote" ? "Thanks for your quote request" : "Thanks for getting the guidebook"}, ${"Hi {{first_name}},\n\nThank you.\n\nThe Labb team\ninfo@labb.com"})`;
    return go(req, page("emails"));
  }

  if (action === "step-delete") {
    const id = Number(field(fd, "id", 12));
    const step = c.steps.find((x) => x.id === id);
    if (step && (step.kind !== "email" || c.emails.length > 1)) {
      await removeStepFromRuns(id);
      await db`delete from sequence_steps where id = ${id}`;
      await flash(step.kind === "email" ? "Email removed. It won't go to anyone who hasn't received it yet." : "Thank-you email removed.");
    } else await flash("A sequence needs at least one email.", "error");
    return go(req, page());
  }

  if (action === "test") {
    const id = Number(field(fd, "id", 12));
    const ok = await sendTestStep(slug, id, admin.email, field(fd, "industry", 60) || null);
    await flash(ok ? `Test sent to ${admin.email}.` : "The test didn't send. Check the mail settings.", ok ? "ok" : "error");
    return go(req, page("emails", `#step-${id}`));
  }

  if (action === "enroll") {
    if (fd.get("confirm") !== "1") { await flash("Check the box to confirm before starting the sequence.", "error"); return go(req, page("recipients")); }
    let keys = fd.getAll("keys").map(String).filter(Boolean);
    if (field(fd, "scope", 10) === "all") {
      const f = { group: field(fd, "group", 20), industry: field(fd, "industry", 60), state: field(fd, "state", 2), q: field(fd, "q", 100), source: field(fd, "source", 10) };
      keys = (await recipientsFor(slug, f, 50000)).rows.map((r) => r.key);
    }
    if (!keys.length) { await flash("Select at least one person.", "error"); return go(req, page("recipients")); }
    const when = field(fd, "when", 10);
    const date = field(fd, "date", 10);
    const start = when === "date" && /^\d{4}-\d{2}-\d{2}$/.test(date) ? nineAmEt(new Date(`${date}T12:00:00Z`)) : new Date();
    const perRaw = Math.floor(Number(field(fd, "per_day", 6)));
    const perDay = fd.get("limit") === "1" && perRaw > 0 ? perRaw : null;
    const r = await enrollPeople(slug, keys, { start, perDay, by });
    const when$ = start > new Date(Date.now() + 60_000) ? `starting ${start.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" })}` : "starting with the next 1 PM Eastern send";
    await flash(`${c.seq.name} started for ${r.started} ${r.started === 1 ? "person" : "people"}, ${when$}${perDay && r.days > 1 ? `, ${perDay} new people a day over ${r.days} days` : ""}.${r.started < keys.length ? ` ${keys.length - r.started} skipped (already in it or unsubscribed).` : ""}`);
    return go(req, page("people"));
  }

  if (action === "stop") {
    const run = field(fd, "run", 20);
    if (/^\d+$/.test(run)) {
      const [r] = await db<{ lead_id: string | null }[]>`select lead_id from sequence_runs where id = ${run} and sequence = ${slug}`;
      if (r) {
        await stopSequence(run);
        if (r.lead_id) await db`insert into lead_events (lead_id, actor_id, actor_name, event, detail) values (${r.lead_id}, ${admin.id}, ${admin.name}, 'sequence', ${`${c.seq.name} stopped`})`.catch(() => {});
        await flash("Stopped. No more emails go to that person.");
      }
    }
    return go(req, page("people"));
  }

  if (action === "pause" || action === "resume") {
    await setPaused(slug, action === "pause");
    await flash(action === "pause" ? `${c.seq.name} is paused. Nothing in it goes out until you resume it.` : `${c.seq.name} resumed. Everyone's remaining emails moved back by the time it was paused, at 1 PM Eastern on weekdays.`);
    return go(req, field(fd, "back", 200).startsWith("/admin/sequences") ? field(fd, "back", 200) : page());
  }

  if (action === "archive") {
    const [act] = await db<{ n: number }[]>`select count(*)::int as n from sequence_runs where sequence = ${slug} and status = 'active'`;
    if (act.n) { await flash(`Stop the ${act.n} active ${act.n === 1 ? "person" : "people"} first.`, "error"); return go(req, page("settings")); }
    await db`update email_sequences set archived = true, updated_at = now() where slug = ${slug}`;
    await flash(`${c.seq.name} archived.`);
    return go(req, "/admin/sequences");
  }
  return go(req, page());
}
