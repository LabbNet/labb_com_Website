-- Lead to client (LC-2): a card-paid quote saves a card without charging it, picks a start date and,
-- on that date, is handed to Labb's billing system. New statuses: scheduled (card saved, waiting for its
-- start date), started (handover accepted) and handover_failed. `flow` records which flow a quote was
-- signed under; NULL (signed before this release) means checkout. The explicit Stripe customer reuses
-- the existing stripe_customer column.
alter table sales_quotes drop constraint if exists sales_quotes_status_check;
alter table sales_quotes add constraint sales_quotes_status_check
  check (status in ('draft', 'sent', 'viewed', 'signed', 'paid', 'declined', 'expired', 'scheduled', 'started', 'handover_failed'));

alter table sales_quotes
  add column if not exists flow text,
  add column if not exists start_date date,
  add column if not exists stripe_payment_method text,
  add column if not exists card_session text,
  add column if not exists consent_text text,
  add column if not exists consent_at timestamptz,
  add column if not exists handover_body text,
  add column if not exists handover_attempts int not null default 0,
  add column if not exists handover_next_at timestamptz,
  add column if not exists handover_claimed_at timestamptz,
  add column if not exists handover_error jsonb,
  add column if not exists handover_result jsonb,
  add column if not exists handover_alerted_at timestamptz,
  add column if not exists started_at timestamptz;

alter table sales_quotes drop constraint if exists sales_quotes_flow_check;
alter table sales_quotes add constraint sales_quotes_flow_check check (flow in ('checkout', 'lead-to-client'));

create index if not exists sales_quotes_handover_due on sales_quotes (status, start_date, handover_next_at)
  where flow = 'lead-to-client';
