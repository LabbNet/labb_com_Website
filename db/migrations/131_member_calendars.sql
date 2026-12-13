-- CPP members connect their own Google Calendar or Outlook (Microsoft 365) with one click (James, 2026-12-13).
-- Labb reads their busy times and adds the appointments they book to that calendar. Tokens are stored encrypted.
create table if not exists member_calendars (
  member_id uuid primary key references members(id) on delete cascade,
  provider text not null check (provider in ('google', 'microsoft')),
  account_email text,
  access_token text,
  refresh_token text not null,
  expires_at timestamptz,
  connected_at timestamptz not null default now(),
  error text
);

-- The event Labb added to the host's connected calendar, so a move or cancel updates it there too,
-- and the quote an appointment was booked from.
alter table lead_meetings add column if not exists cal_event_id text;
alter table lead_meetings add column if not exists cal_provider text;
alter table lead_meetings add column if not exists quote_id bigint references sales_quotes(id) on delete set null;
