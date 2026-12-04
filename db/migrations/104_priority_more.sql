-- More High priority contacts from James's Outlook: everyone else at LabCorp, Quest, Concentra, DISA and Abbott/Alere.
-- Automated, billing, results and marketing senders are left out. Anyone already in Contacts moves here; their sequences stop.
insert into contact_imports (email, first_name, last_name, company, phone, title, notes, source, batch, status, list, assigned_at)
select * from (values
  ('klingej@labcorp.com', 'Joe', 'Klingenberg', 'LabCorp', '(407) 730-1760', 'Project Director, Labcorp Employer Services', 'Sent the Labcorp web services API specs (Mar 2026)'),
  ('gordom6@labcorp.com', 'Molly', 'Gordon', 'LabCorp', null, null, 'Attended the Labb Station demo (Sep 2025)'),
  ('ryan.p.osborn@questdiagnostics.com', 'Ryan', 'Osborn', 'Quest Diagnostics', null, null, 'Works with Trisha Long; Labb demo and system access (2026)'),
  ('matthew_dicanio@concentra.com', 'Matt', 'DiCanio', 'Concentra', null, 'EVP, Chief Development and Strategy Officer', 'Joined the eCCF working team (Dec 2022)'),
  ('bosborn@concentra.com', 'Brindle', 'Osborn', 'Concentra', null, 'IS team', 'Invited to the eCCF introduction (Sep 2022)'),
  ('william_saiz@concentra.com', 'William', 'Saiz', 'Concentra', null, 'IS team', 'Invited to the eCCF introduction (Sep 2022)'),
  ('jjtalalai@concentra.com', 'James', 'Talalai', 'Concentra', null, 'IS team', 'Invited to the eCCF introduction (Sep 2022)'),
  ('charles_dugan@concentra.com', 'Charles', 'Dugan', 'Concentra', null, 'IS team', 'Invited to the eCCF introduction (Sep 2022)'),
  ('david.nadell@disa.com', 'David', 'Nadell', 'DISA', null, null, 'DISA contact (2023)'),
  ('marki.doucett@abbott.com', 'Marki', 'Doucett', 'Abbott Toxicology (Alere)', null, 'OEM Sales Manager, Alere Toxicology', 'POCT contract talks (2019)'),
  ('ed.bennett@abbott.com', 'Ed', 'Bennett', 'Abbott Toxicology (Alere)', null, null, 'Long-time Alere relationship (2019); older address ed.bennett@alere.com'),
  ('john.r.parker@abbott.com', 'John', 'Parker', 'Abbott', null, null, 'Lunch meeting (Aug 2022)'),
  ('danielle.michiaels@abbott.com', 'Danielle', 'Michiaels', 'Abbott Toxicology', null, null, 'Account classification, Smart Screens (2022)'),
  ('regina.dyson@abbott.com', 'Regina', 'Dyson', 'Abbott Toxicology', null, null, null),
  ('nancy.salazar@abbott.com', 'Nancy', 'Salazar', 'Abbott Toxicology', null, 'Accounts receivable', null),
  ('sarah.haworth@alere.com', 'Sarah', 'Haworth', 'Alere (now Abbott)', null, null, 'Alere contact (2019); old Alere address, may no longer work')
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
