-- CPP billing on labb.com (Stripe), starting January 1, 2027. One monthly charge per CPP account, on the 1st:
-- the $60 CPP fee (includes the member as the first rep) plus $20 for each added sales rep.
alter table members add column if not exists stripe_customer text;
alter table members add column if not exists cpp_subscription text;
-- Stripe subscription status for the CPP charge: trialing (card on file, billing starts Jan 1), active, past_due, unpaid, canceled.
alter table members add column if not exists cpp_billing_status text;
-- When the account first went past due (failed payment, or no card on file after Jan 1). Cleared once paid.
alter table members add column if not exists cpp_past_due_since date;
create index if not exists members_cpp_subscription_idx on members (cpp_subscription) where cpp_subscription is not null;

-- One past-due email per account per day, so a second server instance can't send twice.
create table if not exists cpp_billing_notices (
  member_id  uuid not null references members(id) on delete cascade,
  day        date not null,
  kind       text not null,
  sent_at    timestamptz not null default now(),
  primary key (member_id, day, kind)
);

-- Fee sheet rows can be linked to a member by hand; re-match by email (main or alternate) for rows still unlinked.
update cpp_fee_sheet f set member_id = m.id
from members m
where f.member_id is null and m.role = 'member'
  and (lower(trim(m.email)) = any (string_to_array(lower(replace(f.emails, ' ', '')), ';'))
       or exists (select 1 from member_emails e where e.member_id = m.id and lower(e.email) = any (string_to_array(lower(replace(f.emails, ' ', '')), ';'))));
update members m set cpp_fee_status = f.status, cpp_fee_note = f.note, cpp_fee_as_of = '2026-11-23'
from cpp_fee_sheet f where f.member_id = m.id and m.cpp_fee_status is distinct from f.status and m.cpp_fee_status = 'not_billed';

-- Fee sheet rows get an id so an admin can link a row to a member by hand.
alter table cpp_fee_sheet add column if not exists id bigserial;
