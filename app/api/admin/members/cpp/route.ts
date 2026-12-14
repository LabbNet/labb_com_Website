import { currentMember, EMAIL_RE, logEvent, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { clientIp, field, go } from "@/lib/http";
import { countersign, saveTemplate, sendContract, sendTerminationNotice, sendCppRemovalNotice } from "@/lib/contracts";
import { audit, memberEvent, webCtx, type Db } from "@/lib/admin/context";
import { MEMBER_NOT_FOUND, setCppProgram } from "@/lib/admin/members";

// CPP program record for a member: start date, program and fee status, and signed contract files.
// The program record is saved by lib/admin/members.ts (shared with the MCP tools). Everything else here
// (contracts, terminate, delete, merge, billing, reps, alternate emails...) is web only and stays inline.
const MAX_BYTES = 15 * 1024 * 1024;
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

function sniff(ext: string, b: Uint8Array) {
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  if (ext === "pdf") return starts(0x25, 0x50, 0x44, 0x46); // %PDF
  if (ext === "docx") return starts(0x50, 0x4b, 0x03, 0x04); // zip
  if (ext === "doc") return starts(0xd0, 0xcf, 0x11, 0xe0);
  if (ext === "png") return starts(0x89, 0x50, 0x4e, 0x47);
  if (ext === "jpg" || ext === "jpeg") return starts(0xff, 0xd8, 0xff);
  return false;
}

export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return go(req, "/login?next=/admin/members");
  if (!(await sameOrigin())) return go(req, "/admin/members");
  const fd = await req.formData();
  const id = field(fd, "id", 40);
  const action = field(fd, "action", 20);
  const back = `/admin/members/${id}`;
  const db = sql();
  if (action === "template") {
    const file = fd.get("agreement");
    const title = field(fd, "title", 120) || "Channel Partner Program Agreement";
    const version = field(fd, "version", 30);
    const backT = "/admin/members/agreement";
    if (!(file instanceof File) || !file.size || !version) {
      await setFlash("Choose the agreement PDF and enter its version.", "error", undefined, "/admin");
      return go(req, backT);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (file.size > MAX_BYTES || !sniff("pdf", bytes)) {
      await setFlash("Upload the agreement as a PDF under 15 MB.", "error", undefined, "/admin");
      return go(req, backT);
    }
    try {
      await saveTemplate(bytes, file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 160), title, version, admin.id);
    } catch {
      await setFlash("That PDF couldn't be read. Export it again and upload the new copy.", "error", undefined, "/admin");
      return go(req, backT);
    }
    await setFlash(`${title} version ${version} is now the agreement sent for signature.`, "ok", undefined, "/admin");
    return go(req, backT);
  }
  // Email the agreement to every active CPP member with no agreement on file and no open signing link.
  if (action === "send-missing") {
    const flashL = (msg: string, k: "ok" | "error" = "ok") => setFlash(msg, k, undefined, "/admin");
    if (field(fd, "confirm", 5) !== "yes") { await flashL("Check the box to confirm the send.", "error"); return go(req, "/admin/members"); }
    const targets = await db<{ id: string; email: string }[]>`
      select m.id, m.email from members m
      where role = 'member' and cpp_status not in ('prospect', 'terminated') and status <> 'disabled'
        and not exists (select 1 from member_contracts c where c.member_id = m.id)
        and not exists (select 1 from contract_requests r where r.member_id = m.id and r.status in ('sent', 'viewed') and r.expires_at > now())
      order by lower(name)`;
    let sent = 0;
    const failed: string[] = [];
    for (const t of targets) {
      const r = await sendContract(t.id, admin.id);
      if (r.error) failed.push(t.email);
      else { sent++; await logEvent(t.id, "contract_sent", `Signing link emailed to ${r.to} (sent to all members missing an agreement)`, admin.id); }
    }
    await flashL(`CPP agreement sent to ${sent} ${sent === 1 ? "member" : "members"}. Links work for 30 days.${failed.length ? ` Didn't send to: ${failed.slice(0, 10).join(", ")}${failed.length > 10 ? ` and ${failed.length - 10} more` : ""}.` : ""}`, failed.length ? "error" : "ok");
    return go(req, "/admin/members?cpp=missing");
  }
  const [m] = await db<{ id: string; name: string; cpp_status: string; cpp_start_date: string | null; cpp_fee_status: string | null }[]>`
    select id, name, cpp_status, to_char(cpp_start_date, 'YYYY-MM-DD') as cpp_start_date, cpp_fee_status from members where id = ${id}`;
  if (!m) return go(req, "/admin/members");
  const flash = (msg: string, kind: "ok" | "error" = "ok") => setFlash(msg, kind, undefined, "/admin");
  const ctx = await webCtx(admin);
  // A change, its member_events row and its admin_events row commit together.
  const begin = <T,>(fn: (tx: Db) => Promise<T>) => db.begin((tx) => fn(tx as unknown as Db)) as Promise<T>;

  // Edit the member's details: name, business, legal name, email, username, phone, city, state.
  if (action === "details") {
    const [t] = await db<{ name: string; email: string; username: string; role: string }[]>`
      select name, email, username, role from members where id = ${m.id}`;
    if (!t || t.role === "admin" || t.role === "reader") return go(req, "/admin/members");
    const name = field(fd, "name", 120), email = field(fd, "email", 160).toLowerCase(), username = field(fd, "username", 40).toLowerCase();
    const clinic = field(fd, "clinic", 160), legal = field(fd, "legal_name", 200), phone = field(fd, "phone", 40);
    const city = field(fd, "city", 80), state = field(fd, "state", 40);
    if (!name || !EMAIL_RE.test(email)) { await flash("Enter a name and a valid email address.", "error"); return go(req, back); }
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) { await flash("Username must be 3 to 40 letters, numbers, dots, dashes or underscores.", "error"); return go(req, back); }
    const [dupE] = await db<{ name: string }[]>`
      select name from members where id <> ${m.id} and (lower(email) = ${email} or id in (select member_id from member_emails where lower(email) = ${email}))`;
    if (dupE) { await flash(`${email} is already used by ${dupE.name}.`, "error"); return go(req, back); }
    const [dupU] = await db<{ name: string }[]>`select name from members where lower(username) = ${username} and id <> ${m.id}`;
    if (dupU) { await flash(`The username ${username} is already taken.`, "error"); return go(req, back); }
    await db`
      update members set name = ${name}, email = ${email}, username = ${username}, clinic = ${clinic || null},
        legal_name = ${legal || null}, phone = ${phone || null}, city = ${city || null}, state = ${state || null}, updated_at = now()
      where id = ${m.id}`;
    const changed = [t.name !== name && "name", t.email.toLowerCase() !== email && "email", t.username.toLowerCase() !== username && "username"].filter(Boolean).join(", ");
    await logEvent(m.id, "details_updated", changed || "details", admin.id);
    await import("@/lib/cppBilling").then((b) => b.relinkFeeSheet()).catch((e) => console.error("[cpp] fee relink", e));
    await import("@/lib/cppAgreements").then((a) => a.relinkAgreements()).catch((e) => console.error("[cpp] agreement relink", e));
    await flash(`Saved ${name}'s details.${t.email.toLowerCase() !== email ? ` Sign-in and CPP emails now go to ${email}.` : ""}`);
    return go(req, back);
  }

  if (action === "shelf-life") {
    const on = fd.get("on") === "1";
    await db`update members set shelf_life_tracker = ${on}, updated_at = now() where id = ${m.id}`;
    await logEvent(m.id, on ? "shelf_life_on" : "shelf_life_off", undefined, admin.id);
    await flash(on ? `Shelf-Life Tracker is on for ${m.name}.` : `Shelf-Life Tracker is off for ${m.name}.`);
    return go(req, back);
  }

  if (action === "program") {
    const start = field(fd, "start", 10);
    const raw = fd.get("cpp_status");
    const status = raw === "inactive" ? "inactive" : raw === "prospect" ? "prospect" : raw === "terminated" ? "terminated" : "active";
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
      await flash("Enter the start date as a full date.", "error");
      return go(req, back);
    }
    const rawFee = field(fd, "cpp_fee_status", 20);
    // A blank or unknown fee select means "unknown" (null), as main's form has always sent it.
    const fee = rawFee === "current" || rawFee === "past_due" || rawFee === "not_billed" ? rawFee : null;
    const r = await setCppProgram(ctx, m.id, { start: start || null, status, fee });
    // An admin or reader account isn't managed here (main's member page 404s them).
    if (!r.ok && r.error === MEMBER_NOT_FOUND) return go(req, "/admin/members");
    await (r.ok ? flash(r.message) : flash(r.error, "error"));
    return go(req, back);
  }

  if (action === "upload") {
    const file = fd.get("contract");
    if (!(file instanceof File) || !file.size) {
      await flash("Choose a contract file to upload.", "error");
      return go(req, back);
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!TYPES[ext]) {
      await flash("Contracts can be PDF, Word, PNG or JPG files.", "error");
      return go(req, back);
    }
    if (file.size > MAX_BYTES) {
      await flash("That file is over 15 MB. Upload a smaller copy.", "error");
      return go(req, back);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!sniff(ext, bytes)) {
      await flash(`That file doesn't look like a real .${ext} file.`, "error");
      return go(req, back);
    }
    const name = file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 160);
    const note = field(fd, "note", 300) || null;
    await begin(async (tx) => {
      const [c] = await tx<{ id: string }[]>`
        insert into member_contracts (member_id, filename, content_type, size_bytes, data, note, uploaded_by)
        values (${m.id}, ${name}, ${TYPES[ext]}, ${bytes.length}, ${Buffer.from(bytes)}, ${note}, ${admin.id}) returning id`;
      await memberEvent(ctx, m.id, "contract_uploaded", name, tx);
      await audit(ctx, "member", m.id, "contract_uploaded", `${name} (#${c.id})`, tx);
    });
    await flash(`Contract uploaded for ${m.name}.`);
    return go(req, back);
  }

  if (action === "send-contract") {
    const r = await sendContract(m.id, admin.id);
    const toList = field(fd, "from", 10) === "list";
    const say = toList ? (msg: string, k: "ok" | "error" = "ok") => setFlash(msg, k, undefined, "/admin") : flash;
    if (r.error) await say(r.error, "error");
    else {
      await logEvent(m.id, "contract_sent", `Signing link emailed to ${r.to}`, admin.id);
      await say(`Contract sent to ${r.to}. The signing link works for 30 days.`);
    }
    return go(req, toList ? "/admin/members?cpp=missing" : back);
  }

  if (action === "countersign") {
    const title = field(fd, "title", 120);
    if (!title) {
      await flash("Enter your title for the signature line.", "error");
      return go(req, back);
    }
    const r = await countersign(field(fd, "rid", 20), { id: admin.id, name: admin.name }, title, clientIp(req.headers));
    if (r.error) await flash(r.error, "error");
    else {
      await logEvent(m.id, "contract_countersigned", `Countersigned by ${admin.name}`, admin.id);
      await flash(`Countersigned. The fully executed agreement was emailed to ${r.company ?? "the partner"} and saved to Contracts.`);
    }
    return go(req, back);
  }

  // Terminate the member's CPP contract and email the (edited) termination notice.
  if (action === "terminate") {
    const [t] = await db<{ email: string; role: string; cpp_status: string }[]>`select email, role, cpp_status from members where id = ${m.id}`;
    if (!t || t.role !== "member") return go(req, "/admin/members");
    const subject = field(fd, "subject", 200), body = String(fd.get("body") ?? "").trim().slice(0, 6000);
    if (!subject || !body) { await flash("Enter the email subject and message.", "error"); return go(req, back); }
    await db`
      update members set cpp_status = 'terminated', cpp_terminated_at = now(),
        cpp_status_changed_at = case when cpp_status <> 'terminated' then now() else cpp_status_changed_at end,
        status = 'disabled', session_version = session_version + 1, updated_at = now()
      where id = ${m.id}`;
    await db`update members set status = 'disabled', session_version = session_version + 1, updated_at = now() where parent_member_id = ${m.id} and role = 'rep'`;
    const sent = await sendTerminationNotice(t.email, subject, body);
    await logEvent(m.id, "cpp_terminated", sent ? `Notice emailed to ${t.email}` : "Notice did not send", admin.id);
    await flash(`${m.name}'s CPP contract is terminated.${sent ? ` The notice was emailed to ${t.email}.` : " The notice did not send. Check the mail settings."}`, sent ? "ok" : "error");
    return go(req, back);
  }

  // Delete a CPP account (members only, never admins or readers), optionally emailing a removal notice first.
  if (action === "delete-account") {
    const [t] = await db<{ id: string; name: string; email: string; role: string }[]>`select id, name, email, role from members where id = ${m.id}`;
    if (!t || t.role !== "member") {
      await flash("Only CPP member accounts can be deleted here.", "error");
      return go(req, back);
    }
    const notify = field(fd, "notify", 3) === "yes";
    const reason = field(fd, "reason", 20);
    if (notify && !["no-contract", "non-payment", "both"].includes(reason)) {
      await flash("Choose why the member is being removed before sending a notice.", "error");
      return go(req, back);
    }
    // Stop billing for this account's sales reps before their logins are deleted with the account.
    const { cancelCppSubscription, activeRepCount } = await import("@/lib/cppBilling");
    const repCount = await activeRepCount(t.id).catch(() => 0);
    await cancelCppSubscription(t.id).catch((e) => console.error("[cpp] cancel billing on delete", e));
    let sent = false;
    if (notify) sent = await sendCppRemovalNotice(t.email, t.name, reason as "no-contract" | "non-payment" | "both").catch(() => false);
    await db`delete from members where id = ${t.id} and role = 'member'`;
    console.log(`[cpp] ${admin.name} deleted CPP account ${t.email} (notice: ${notify ? (sent ? `sent, ${reason}` : "failed") : "none"})`);
    await flash(
      `Deleted ${t.name}'s CPP account (${t.email}). Any Stripe CPP billing was canceled.` + (repCount ? ` Its ${repCount} sales rep${repCount === 1 ? "" : "s"} were removed.` : "") +
        (notify ? (sent ? " The removal notice was emailed." : " The removal notice did not send. Check the mail settings.") : " No email was sent."),
      notify && !sent ? "error" : "ok",
    );
    return go(req, "/admin/members");
  }

  // Same-name accounts that are different people: stop offering them for merging.
  if (action === "not-duplicate") {
    const key = field(fd, "name_key", 160).toLowerCase();
    if (key) await db`insert into cpp_not_duplicates (name_key, dismissed_by) values (${key}, ${admin.id}) on conflict (name_key) do nothing`;
    await flash(`Okay. Accounts named "${key}" won't be offered for merging again.`);
    return go(req, "/admin/members");
  }

  // Link an unmatched signed agreement (PandaDoc or Jotform, in Google Drive) to this member.
  if (action === "link-agreement") {
    const { linkAgreement } = await import("@/lib/cppAgreements");
    const r = await linkAgreement(field(fd, "source", 10), field(fd, "key", 80), m.id, admin.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Linked "${r.title}" to ${r.name}.`);
    return go(req, "/admin/members");
  }

  // Email the member a link to Billing in their member area (add or update the card).
  if (action === "billing-reminder") {
    const { sendBillingReminder } = await import("@/lib/cppBilling");
    const r = await sendBillingReminder(m.id, admin.id).catch((e) => { console.error("[cpp-billing] reminder", e); return { error: "The email didn't send. Try again." }; });
    if ("error" in r && r.error) await flash(r.error, "error");
    else if ("email" in r) await flash(`Billing email sent to ${r.email}.`);
    return go(req, back);
  }

  // Link a row on Kelly's CPP fee list to this member.
  if (action === "link-fee") {
    const { linkFeeRow } = await import("@/lib/cppBilling");
    const r = await linkFeeRow(field(fd, "row", 20), m.id, admin.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Linked "${r.partner}" on the CPP fee list to ${r.name}.`);
    return go(req, "/admin/members");
  }

  // Alternate emails on the member's login.
  if (action === "add-email" || action === "remove-email") {
    const { addAltEmail, removeAltEmail } = await import("@/lib/memberEmails");
    const r = action === "add-email" ? await addAltEmail(m.id, field(fd, "email", 160), admin.id) : await removeAltEmail(m.id, field(fd, "alt", 20), admin.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(action === "add-email" ? `Added ${r.email}. ${m.name} can now sign in with it.` : `Removed ${r.email}. It no longer signs in to this account.`);
    return go(req, back);
  }

  // Remove a sales rep (cancels their $20/month Stripe subscription and deletes the login).
  if (action === "remove-rep") {
    const { removeRep } = await import("@/lib/cppReps");
    const r = await removeRep(m.id, field(fd, "rep", 40), admin.id);
    if ("error" in r && r.error) await flash(r.error, "error");
    else await flash(`Removed sales rep ${r.name} and canceled their $20/month subscription.`);
    return go(req, back);
  }

  // Merge another CPP account into this one; the other account's login is deleted.
  if (action === "merge") {
    const { mergeCppAccounts } = await import("@/lib/cppMerge");
    const { cancelCppSubscription, syncRepQuantity } = await import("@/lib/cppBilling");
    const fromId = field(fd, "from", 40);
    // Both accounts have live Stripe billing: keep the main account's and cancel the merged one's.
    // Otherwise the merged account's billing (if any) moves to the main account.
    if (/^[0-9a-f-]{36}$/i.test(fromId) && fromId !== m.id) {
      const both = await db<{ n: number }[]>`
        select count(*)::int as n from members where id in (${m.id}, ${fromId}) and cpp_subscription is not null
          and cpp_billing_status in ('trialing', 'active', 'past_due', 'unpaid')`;
      if (both[0]?.n === 2) await cancelCppSubscription(fromId).catch((e) => console.error("[cpp] cancel billing on merge", e));
    }
    const r = await mergeCppAccounts(m.id, field(fd, "from", 40), admin.id).catch((e) => {
      console.error("[cpp] merge failed", e);
      return { error: "The merge failed and nothing was changed. Try again." };
    });
    if ("error" in r && r.error) await flash(r.error, "error");
    else if ("from" in r && r.from) {
      await syncRepQuantity(m.id).catch((e) => console.error("[cpp] rep sync after merge", e));
      await import("@/lib/cppBilling").then((b) => b.relinkFeeSheet()).catch(() => {});
      await flash(`Merged ${r.from.name} (${r.from.email}) into this account. Its contracts, payment status and records are here now, and ${r.from.email} is kept as an alternate sign-in email.`);
    }
    const after = field(fd, "back", 120);
    return go(req, after.startsWith("/admin/members") ? after : back);
  }

  if (action === "delete-contract") {
    const cid = field(fd, "cid", 20);
    if (/^\d+$/.test(cid)) {
      const c = await begin(async (tx) => {
        const [row] = await tx<{ filename: string }[]>`delete from member_contracts where id = ${cid} and member_id = ${m.id} returning filename`;
        if (row) {
          await memberEvent(ctx, m.id, "contract_deleted", row.filename, tx);
          await audit(ctx, "member", m.id, "contract_deleted", `${row.filename} (#${cid})`, tx);
        }
        return row;
      });
      if (c) await flash(`Deleted ${c.filename}.`);
    }
    return go(req, back);
  }

  return go(req, back);
}
