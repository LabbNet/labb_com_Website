-- High priority contacts: partners and key accounts (labs, occupational health networks, manufacturers) kept apart
-- from the general lists. They never receive mass email: no Labb Report, CPP mailings or email sequences.
alter table contact_imports drop constraint if exists contact_imports_list_check;
alter table contact_imports add constraint contact_imports_list_check check (list in ('employers', 'clinics', 'treatment', 'corrections', 'clinic-locations', 'fastest-labs', 'delivery', 'priority'));
alter table contact_imports add column if not exists title text;
alter table contact_imports add column if not exists notes text;
