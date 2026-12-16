-- Post-call feedback survey Labb sends prospects and clients after a call or meeting.
-- One row per survey sent. The link carries a random token; only its hash is stored.
create table if not exists meeting_surveys (
  id                 bigserial primary key,
  token_hash         text not null unique,
  lead_id            bigint not null references leads(id) on delete cascade,
  meeting_id         bigint references lead_meetings(id) on delete set null,
  sent_to            text not null,
  recipient_name     text,
  host_name          text,
  sent_by            uuid references members(id) on delete set null,
  sent_at            timestamptz not null default now(),
  expires_at         timestamptz not null default now() + interval '60 days',
  opened_at          timestamptz,
  submitted_at       timestamptz,
  value_rating       smallint check (value_rating between 1 and 5),
  solution_rating    smallint check (solution_rating between 1 and 5),
  technology_rating  smallint check (technology_rating between 1 and 5),
  staff_rating       smallint check (staff_rating between 1 and 5),
  knowledge_rating   smallint check (knowledge_rating between 1 and 5),
  comments           text
);
create index if not exists meeting_surveys_lead_idx on meeting_surveys (lead_id);
create index if not exists meeting_surveys_meeting_idx on meeting_surveys (meeting_id);
create index if not exists meeting_surveys_submitted_idx on meeting_surveys (submitted_at desc);
