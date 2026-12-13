-- Clear the reads schedule so Angela can set it up from scratch (James, 2026-12-13).
-- Nothing is deleted: every shift is copied to read_shifts_backup_20261213 first, then open shifts are marked
-- canceled. Night days stay recorded in read_night_days, so default night coverage isn't re-created for them.
create table if not exists read_shifts_backup_20261213 as select * from read_shifts;

update read_swaps set status = 'canceled', decided_at = now() where status = 'offered';

do $$ declare n int; begin
  update read_shifts set status = 'canceled', decided_at = now() where status in ('approved', 'requested');
  get diagnostics n = row_count;
  raise notice '[reads] schedule cleared: % shift(s) canceled, backup in read_shifts_backup_20261213', n;
end $$;
