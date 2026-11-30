-- Pause a sequence: nothing in it goes out until it's resumed. People can still be added while paused.
alter table email_sequences add column if not exists paused boolean not null default false;
alter table email_sequences add column if not exists paused_at timestamptz;
