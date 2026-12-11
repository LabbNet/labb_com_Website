import "server-only";
import { EMAIL_RE } from "@/lib/auth";
import { sql } from "@/lib/db";

// Alternate emails on a CPP member login (member_emails). Sign-in accepts any of them with the
// account's password, and mail sent to the member's main address also goes to them (lib/mail.ts).
export type AltEmail = { id: string; email: string; created_at: Date };

export async function listAltEmails(memberId: string) {
  return sql()<AltEmail[]>`select id::text, email, created_at from member_emails where member_id = ${memberId} order by created_at`;
}

// Who already uses this email as a main or alternate address, if anyone (optionally ignoring one member).
export async function emailOwner(email: string, exceptId?: string) {
  const e = email.trim().toLowerCase();
  const [row] = await sql()<{ id: string; name: string }[]>`
    select m.id, m.name from members m
    where (lower(m.email) = ${e} or m.id in (select member_id from member_emails where lower(email) = ${e}))
      and m.id <> ${exceptId ?? "00000000-0000-0000-0000-000000000000"}
    limit 1`;
  return row ?? null;
}

export async function addAltEmail(memberId: string, raw: string, actorId: string | null) {
  const email = raw.trim().toLowerCase().slice(0, 160);
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address." };
  const db = sql();
  const [m] = await db<{ id: string; email: string; role: string }[]>`select id, email, role from members where id = ${memberId}`;
  if (!m || m.role !== "member") return { error: "Alternate emails are for CPP member accounts." };
  if (m.email.toLowerCase() === email) return { error: `${email} is already the main email on this account.` };
  const [mine] = await db<{ id: string }[]>`select id::text from member_emails where member_id = ${memberId} and lower(email) = ${email}`;
  if (mine) return { error: `${email} is already on this account.` };
  const owner = await emailOwner(email);
  if (owner) return { error: `${email} is already used by another Labb account, so it can't be added here.` };
  await db`insert into member_emails (member_id, email, added_by) values (${memberId}, ${email}, ${actorId})`;
  await db`insert into member_events (member_id, actor_id, event, detail) values (${memberId}, ${actorId}, 'alt_email_added', ${email})`;
  await import("@/lib/cppBilling").then((b) => b.relinkFeeSheet()).catch((e) => console.error("[cpp] fee relink", e));
    await import("@/lib/cppAgreements").then((a) => a.relinkAgreements()).catch((e) => console.error("[cpp] agreement relink", e));
  return { ok: true as const, email };
}

export async function removeAltEmail(memberId: string, altId: string, actorId: string | null) {
  if (!/^\d+$/.test(altId)) return { error: "That email isn't on this account." };
  const db = sql();
  const [r] = await db<{ email: string }[]>`delete from member_emails where id = ${altId} and member_id = ${memberId} returning email`;
  if (!r) return { error: "That email isn't on this account." };
  await db`insert into member_events (member_id, actor_id, event, detail) values (${memberId}, ${actorId}, 'alt_email_removed', ${r.email})`;
  return { ok: true as const, email: r.email };
}
