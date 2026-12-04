-- Cynergy (cynergymro.com) contacts from James's Outlook: people plus their team inboxes.
-- Anyone already in Contacts moves here; their sequences stop.
insert into contact_imports (email, first_name, last_name, company, phone, title, notes, source, batch, status, list, assigned_at)
select * from (values
  ('amoore@cynergymro.com', 'Angela', 'Moore', 'Cynergy', '913-522-4620', 'Chief Executive Officer', 'Cynergy partnership, agreement and Clinic Guidebook MRO content (2026)'),
  ('thogue@cynergymro.com', 'Tucker', 'Hogue', 'Cynergy', null, null, 'Term sheet, contract and 2027 MRO pricing (2026)'),
  ('bbolon@cynergymro.com', 'Brooke', 'Bolon', 'Cynergy', null, 'Schedules for Angela Moore', 'Coordinates meetings and the Kansas City visit (2026)'),
  ('rnguyen@cynergymro.com', 'Rebecca', 'Nguyen', 'Cynergy', '774-200-9915', 'Project Manager', 'Technical integration and billing setup (2026)'),
  ('ekroeger@cynergymro.com', 'Erich', 'Kroeger', 'Cynergy', null, null, 'Integration and billing setup meetings (Aug 2026)'),
  ('mbrewer@cynergymro.com', 'Micah', 'Brewer', 'Cynergy', null, null, 'Integration and billing setup meetings (Aug 2026)'),
  ('customerservice@cynergymro.com', null, null, 'Cynergy', null, 'Customer Care inbox', null),
  ('newcustomer@cynergymro.com', null, null, 'Cynergy', null, 'Customer Setup inbox', null),
  ('finance@cynergymro.com', null, null, 'Cynergy', null, 'Finance inbox', null),
  ('info@cynergymro.com', null, null, 'Cynergy', null, 'Sales and product information inbox', null)
) v(email, first_name, last_name, company, phone, title, notes)
cross join (select 'other'::text, 'High priority (from Outlook, Dec 2026)'::text, 'assigned'::text, 'priority'::text, now()) x(source, batch, status, list, at)
on conflict (lower(email)) do update set list = 'priority', status = 'assigned', assigned_at = now(), updated_at = now(),
  first_name = coalesce(contact_imports.first_name, excluded.first_name), last_name = coalesce(contact_imports.last_name, excluded.last_name),
  company = excluded.company, phone = coalesce(contact_imports.phone, excluded.phone),
  title = coalesce(excluded.title, contact_imports.title), notes = coalesce(excluded.notes, contact_imports.notes);

with stopped as (
  update sequence_runs r set status = 'stopped', exit_reason = 'Moved to High priority contacts', updated_at = now()
  where r.status = 'active' and lower(r.email) in (select lower(email) from contact_imports where list = 'priority')
  returning r.id
)
update sequence_sends s set status = 'canceled', error = 'Moved to High priority contacts' from stopped where s.run_id = stopped.id and s.status = 'queued';

do $$ begin raise notice '[priority] % high priority contacts', (select count(*) from contact_imports where list = 'priority'); end $$;
