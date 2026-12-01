-- Restart both campaigns on the cleaned list (2026-12-01). Runs where nobody has received an email yet are removed;
-- the app then re-enrolls everyone eligible in random order (lib/sequences.ts runSequenceRestart): 250 employers
-- (delivery companies included) and 150 clinics per weekday, from 1 PM Eastern today. Anyone who already got
-- email 1 keeps their run and schedule, so no one gets email 1 twice.
delete from sequence_runs r
where r.sequence in ('employer-campaign', 'clinic-guidebook-campaign') and r.status = 'active'
  and not exists (select 1 from sequence_sends s where s.run_id = r.id and s.status in ('sent', 'sending', 'failed'));
update email_sequences set paused = false, paused_at = null, updated_at = now() where slug in ('employer-campaign', 'clinic-guidebook-campaign');
insert into site_settings (key, value) values ('sequence_restart_2026_12_01', 'pending') on conflict (key) do update set value = 'pending';
do $$ begin raise notice '[sequence restart] kept % runs that already received email', (select count(*) from sequence_runs where sequence in ('employer-campaign', 'clinic-guidebook-campaign') and status = 'active'); end $$;
