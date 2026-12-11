-- CPP sales reps. A CPP member adds reps to their account; each rep has their own login (role 'rep')
-- and sees the same member area as the account it belongs to. Each rep is a $20/month Stripe subscription.
do $$ begin
  alter table members drop constraint if exists members_role_check;
  alter table members add constraint members_role_check check (role in ('member', 'admin', 'learner', 'reader', 'rep'));
end $$;
alter table members add column if not exists parent_member_id uuid references members(id) on delete cascade;
alter table members add column if not exists rep_stripe_subscription text;
create index if not exists members_parent_idx on members (parent_member_id) where parent_member_id is not null;
