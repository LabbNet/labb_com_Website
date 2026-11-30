-- Employer guidebook campaign: runs can end as 'converted' (the contact downloaded a guidebook or asked for a quote).
alter table sequence_runs drop constraint if exists sequence_runs_status_check;
alter table sequence_runs add constraint sequence_runs_status_check check (status in ('active', 'completed', 'stopped', 'unsubscribed', 'converted'));
alter table sequence_runs add column if not exists exit_reason text;
