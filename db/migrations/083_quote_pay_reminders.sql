-- Payment reminders for quotes signed but not paid by card: how many were sent and when.
alter table sales_quotes add column if not exists pay_reminders int not null default 0;
alter table sales_quotes add column if not exists pay_reminded_at timestamptz;
