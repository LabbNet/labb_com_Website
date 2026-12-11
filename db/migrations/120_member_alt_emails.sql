-- Alternate emails on a CPP member login. The member can sign in with any of them (same password),
-- and Labb email sent to the member's main address also goes to these.
create table if not exists member_emails (
  id          bigserial primary key,
  member_id   uuid not null references members(id) on delete cascade,
  email       text not null,
  added_by    uuid references members(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists member_emails_email_key on member_emails (lower(email));
create index if not exists member_emails_member_idx on member_emails (member_id);
