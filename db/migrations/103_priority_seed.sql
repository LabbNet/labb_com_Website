-- First High priority contacts, from James's Outlook: LabCorp, Quest, Concentra and Abbott people he works with.
-- Anyone already in Contacts moves here; any email sequence they're in stops.
insert into contact_imports (email, first_name, last_name, company, phone, title, notes, source, batch, status, list, assigned_at)
select * from (values
  ('martm33@labcorp.com', 'Matthew', 'Martinez', 'LabCorp', '(832) 593-1526', 'Specialty Development Executive, Mid-America, Labcorp Employer Services', 'Network pricing and collection site access (Dec 2026)'),
  ('baynesk@labcorp.com', 'Ken', 'Baynes', 'LabCorp', '(336) 380-3629', null, 'Leadership relationship; arranged the One by Labb demo and the Pinehurst meeting (2026)'),
  ('perinid@labcorp.com', 'Dave', 'Perini', 'LabCorp', null, null, 'Works with Ken Baynes; sent the eCCF (RTI) application information'),
  ('trisha.n.long@questdiagnostics.com', 'Trisha', 'Long', 'Quest Diagnostics', null, 'Account Executive, Workforce Health Solutions', 'Labb account executive; eCCF partnership and 2027 pricing'),
  ('patrick_oglesby@concentra.com', 'Patrick', 'Oglesby', 'Concentra', '678-488-0752', 'SVP, Business Analytics, Operations Analysis and Strategic Pricing', 'Took over Lab/TPA from Katie Goebel (2023)'),
  ('mike_kosuth@concentra.com', 'Mike', 'Kosuth', 'Concentra', '443-676-6098', 'Chief Operating Officer and EVP', 'Executive relationship'),
  ('katie_goebel@concentra.com', 'Katie', 'Goebel', 'Concentra', null, 'Former VP Lab/TPA Services; moved to Concentra IT (2023)', 'Arranged the Concentra NDA and eCCF talks (2022)'),
  ('lisa_fiorelli@concentra.com', 'Lisa', 'Fiorelli', 'Concentra', null, 'Executive Assistant to Mike Kosuth', 'Schedules meetings with Mike Kosuth'),
  ('leah.rich@abbott.com', 'Leah', 'Rich', 'Abbott Toxicology', null, 'Account representative', 'Lab pricing (2024). Abbott support inbox: toxteamgreen@abbott.com'),
  ('toxteamgreen@abbott.com', null, null, 'Abbott Toxicology', null, 'Team Green support inbox', 'Primary Abbott support channel for the account'),
  ('shaina.carter@abbott.com', 'Shaina', 'Carter', 'Abbott Toxicology', null, null, 'Lab service fee discussions (2024)'),
  ('marti.chance@abbott.com', 'Marti', 'Chance', 'Abbott', null, 'Product manager', null)
) v(email, first_name, last_name, company, phone, title, notes)
cross join (select 'other'::text, 'High priority (from Outlook, Dec 2026)'::text, 'assigned'::text, 'priority'::text, now()) x(source, batch, status, list, at)
on conflict (lower(email)) do update set list = 'priority', status = 'assigned', assigned_at = now(), updated_at = now(),
  first_name = coalesce(contact_imports.first_name, excluded.first_name), last_name = coalesce(contact_imports.last_name, excluded.last_name),
  company = excluded.company, phone = coalesce(contact_imports.phone, excluded.phone), title = excluded.title, notes = excluded.notes;

with stopped as (
  update sequence_runs r set status = 'stopped', exit_reason = 'Moved to High priority contacts', updated_at = now()
  where r.status = 'active' and lower(r.email) in (select lower(email) from contact_imports where list = 'priority')
  returning r.id
)
update sequence_sends s set status = 'canceled', error = 'Moved to High priority contacts' from stopped where s.run_id = stopped.id and s.status = 'queued';

do $$ begin raise notice '[priority] % high priority contacts', (select count(*) from contact_imports where list = 'priority'); end $$;
