import "server-only";
import { sql } from "@/lib/db";

// Merge one CPP account into another. Everything the merged-away account owns moves to the main
// account (contracts, signing requests, history, leads, quotes, trade show and shelf-life requests,
// course enrollments, sales reps, meetings, fee and PandaDoc records). Empty details on the main
// account are filled from the merged one. Then the merged-away account and its login are deleted.
export async function mergeCppAccounts(intoId: string, fromId: string, adminId: string) {
  if (intoId === fromId) return { error: "Pick a different account to merge in." };
  const db = sql();
  const accounts = await db<{ id: string; name: string; email: string; clinic: string | null; role: string }[]>`
    select id, name, email, clinic, role from members where id in (${intoId}, ${fromId})`;
  const into = accounts.find((a) => a.id === intoId);
  const from = accounts.find((a) => a.id === fromId);
  if (!into || !from || into.role !== "member" || from.role !== "member") return { error: "Both accounts must be CPP member accounts." };

  await db.begin(async (tx) => {
    // Payment: if the main account isn't marked paying, take the merged account's fee status.
    await tx`
      update members i set cpp_fee_status = f.cpp_fee_status, cpp_fee_note = f.cpp_fee_note, cpp_fee_as_of = f.cpp_fee_as_of
      from members f where i.id = ${intoId} and f.id = ${fromId}
        and f.cpp_fee_status in ('current', 'past_due') and (i.cpp_fee_status is null or i.cpp_fee_status = 'not_billed')`;
    // Stripe billing: move the merged account's card and subscription if the main account has none.
    await tx`
      update members i set stripe_customer = f.stripe_customer, cpp_subscription = f.cpp_subscription,
        cpp_billing_status = f.cpp_billing_status, cpp_past_due_since = f.cpp_past_due_since
      from members f where i.id = ${intoId} and f.id = ${fromId} and f.cpp_subscription is not null
        and (i.cpp_subscription is null or i.cpp_billing_status not in ('trialing', 'active', 'past_due', 'unpaid'))`;
    // Fill empty details on the main account from the merged one.
    await tx`
      update members i set
        phone = coalesce(i.phone, f.phone), city = coalesce(i.city, f.city), state = coalesce(i.state, f.state),
        legal_name = coalesce(i.legal_name, f.legal_name), clinic = coalesce(i.clinic, f.clinic),
        cpp_start_date = coalesce(i.cpp_start_date, f.cpp_start_date)
      from members f where i.id = ${intoId} and f.id = ${fromId}`;

    // Owned records move to the main account.
    await tx`update member_events set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update member_contracts set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update contract_requests set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update trade_show_requests set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update member_quotes set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update shelf_life_requests set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update sales_quotes set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update leads set partner_id = ${intoId} where partner_id = ${fromId}`;
    await tx`update leads set accepted_by = ${intoId} where accepted_by = ${fromId}`;
    await tx`update leads set meeting_host = ${intoId} where meeting_host = ${fromId}`;
    await tx`update sequence_runs set partner_id = ${intoId} where partner_id = ${fromId}`;
    await tx`update cpp_pandadoc_contracts set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update cpp_jotform_contracts set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update cpp_fee_sheet set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update page_views set member_id = ${intoId} where member_id = ${fromId}`;
    await tx`update members set parent_member_id = ${intoId} where parent_member_id = ${fromId} and role = 'rep'`;
    await tx`update member_emails set member_id = ${intoId} where member_id = ${fromId}`;
    // Course enrollments: keep the main account's when both have the same course.
    await tx`delete from course_enrollments where member_id = ${fromId} and course in (select course from course_enrollments where member_id = ${intoId})`;
    await tx`update course_enrollments set member_id = ${intoId} where member_id = ${fromId}`;
    // Booked meetings move unless the main account already has one at the same time.
    await tx`
      update lead_meetings set host_id = ${intoId} where host_id = ${fromId}
        and not exists (select 1 from lead_meetings x where x.host_id = ${intoId} and x.starts_at = lead_meetings.starts_at and x.status = 'booked')`;

    await tx`insert into member_events (member_id, actor_id, event, detail) values (${intoId}, ${adminId}, 'merged', ${`${from.clinic || from.name}: ${from.name} (${from.email})`})`;
    // The merged-away account's calendar settings and login go with it.
    // The merged account's email stays as an alternate sign-in email on the main account.
    await tx`delete from member_emails where lower(email) = ${from.email.toLowerCase()}`;
    if (from.email.toLowerCase() !== into.email.toLowerCase()) {
      await tx`insert into member_emails (member_id, email, added_by) values (${intoId}, ${from.email.toLowerCase()}, ${adminId})`;
    }
    await tx`delete from members where id = ${fromId}`;
  });
  return { ok: true as const, from, into };
}
