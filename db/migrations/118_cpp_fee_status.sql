-- CPP $60/mo fee status per member, from Kelly Ray's "CPP Status 11_23_2026" sheet (Channel Partners - Monthly Fees).
-- current = paying; past_due = billed but behind; not_billed = an active/inactive CPP member not on the sheet.
alter table members add column if not exists cpp_fee_status text;
do $$ begin
  alter table members add constraint members_cpp_fee_status_check check (cpp_fee_status in ('current', 'past_due', 'not_billed'));
exception when duplicate_object then null; end $$;
alter table members add column if not exists cpp_fee_note text;
alter table members add column if not exists cpp_fee_as_of date;

create table if not exists cpp_fee_sheet (
  emails     text not null,   -- one or more addresses, separated by ;
  partner    text not null,
  status     text not null,
  note       text,
  member_id  uuid references members(id) on delete set null
);
insert into cpp_fee_sheet (emails, partner, status, note) values
  ('brian.p@fastestlabs.com', 'Brian Prusik', 'current', null),
  ('charlie.reeves@fastestlabs.com', 'Charlie Reeves', 'current', null),
  ('doug.dickstein@fastestlabs.com', 'Doug Dickstein', 'current', null),
  ('james.d@fastestlabs.com;lindsay.benesek@fastestlabs.com', 'James Dyke & Lindsey Benesek', 'current', null),
  ('james.r@fastestlabs.com', 'James Robinson', 'current', null),
  ('ken.baker@fastestlabs.com', 'Ken Baker', 'past_due', 'Past due Sep, Oct, Nov: Jacksonville $1,205.94 and Wilmington $1,205.94 (incl. late fees)'),
  ('nicholas.barnes@fastestlabs.com', 'Nick Barnes', 'current', null),
  ('mark.tyree@fastestlabs.com', 'Mark & Jennifer Tyree', 'current', null),
  ('tyler.williams@fastestlabs.com', 'Tyler Williams', 'current', null),
  ('drugtestnwchicago@fastestlabs.com', 'Zeeshan Tejani', 'current', null),
  ('brian.k@fastestlabs.com', 'Brian Katcher', 'current', null),
  ('chris.omohundro@fastestlabs.com', 'Chris Omohundro', 'current', null),
  ('miguel.concepcion@fastestlabs.com', 'Miguel Concepcion', 'current', null),
  ('nathan.foster@fastestlabs.com', 'Nathan Foster', 'current', null),
  ('ryan.murphey@fastestlabs.com', 'Ryan Murphy', 'current', null),
  ('marvin.spears@fastestlabs.com', 'Marvin Spears', 'current', null),
  ('alex.baranov@fastestlabs.com', 'Alex Baranov', 'current', null),
  ('randy.sotowa@fastestlabs.com', 'Randy Sotowa', 'current', null),
  ('deepak.kaushik@fastestlabs.com', 'Deepak Kaushik', 'current', null),
  ('carr@fastestlabs.com', 'Nicole Carr', 'past_due', 'Past due: Charlottesville Sep to Nov $877.86, North Richmond Oct to Nov $538.51 (partial payments applied)'),
  ('brian.coates@fastestlabs.com', 'Brian Coates', 'current', null),
  ('joseph.ngai@fastestlabs.com', 'Joseph Ngai', 'current', null),
  ('jamie.welch@fastestlabs.com', 'Jaime Welch', 'current', null),
  ('brad.massoletti@labb.com', 'Brad Massoletti', 'current', 'Not a Fastest Labs location'),
  ('dcwors@fastestlabs.com', 'Carrie Wors', 'current', null),
  ('spencer.d@fastestlabs.com', 'Spencer Davidson', 'current', null),
  ('tristan.courtney@fastestlabs.com', 'Tristan & James Courtney', 'current', null),
  ('eric.cash@fastestlabs.com', 'Eric Cash', 'current', null),
  ('david.shelton@fastestlabs.com', 'David Shelton', 'current', null),
  ('gregg.hecker@fastestlabs.com', 'Gregg Hecker', 'current', null),
  ('cox@fastestlabs.com', 'John & Holli Cox', 'current', null),
  ('john.hackett@fastestlabs.com', 'John Hackett', 'current', null),
  ('jeri.burt@fastestlabs.com', 'Jeri Burt', 'current', null),
  ('dewitte.stewart@fastestlabs.com;john.mclellan@fastestlabs.com', 'John Mclellan & DeWitte Stewart', 'current', null),
  ('johnny.mcnichol@fastestlabs.com;danielle.mcnichol@fastestlabs.com', 'John & Danielle McNichol', 'current', null),
  ('klmoon@fastestlabs.com;lisa.moon@fastestlabs.com', 'Kevin & Lisa Moon', 'current', null),
  ('moon@fastestlabs.com', 'Michael Moon', 'current', null),
  ('england@fastestlabs.com;penny.england@fastestlabs.com', 'Penny England', 'current', null),
  ('hoff-bonsu@fastestlabs.com', 'Sidney Hoff & Hannah Bonsu', 'current', null),
  ('tony.rittenberry@fastestlabs.com', 'Tony Rittenberry & David Schaffer', 'current', null),
  ('quaye@fastestlabs.com', 'Angela Bazemore Quaye', 'current', null),
  ('eric.b@fastestlabs.com;camille.b@fastestlabs.com', 'Eric & Camille Bontrager', 'current', null),
  ('saadman.khan@fastestlabs.com', 'Saadman Khan', 'current', null),
  ('sarah.olson@fastestlabs.com', 'Sarah Olson', 'current', null),
  ('becca.m@fastestlabs.com', 'Rebecca McNish', 'current', null),
  ('matt.salazar@fastestlabs.com', 'Matt Salazar', 'current', null),
  ('mildred.mabirizi@fastestlabs.com', 'Mildred Mabirizi', 'current', null),
  ('alnoor.jamal@fastestlabs.com', 'Alnoor Jamal', 'current', null),
  ('leyli.saadat@fastestlabs.com', 'Leyli Saadat', 'current', null),
  ('marcelo.fm@fastestlabs.com', 'Marcelo Magalhaes', 'current', null),
  ('pratik.trenton@fastestlabs.com', 'Pratik Patel', 'current', null),
  ('kristy.strahan@fastestlabs.com', 'Stu Strahan', 'current', null),
  ('kim@fastestlabs.com;glotzbach@fastestlabs.com', 'Brent & Kim Glotzbach', 'current', null);

-- Match each sheet row to a member by any of its emails.
update cpp_fee_sheet f set member_id = m.id
from members m
where m.role = 'member' and lower(trim(m.email)) = any (string_to_array(lower(replace(f.emails, ' ', '')), ';'));

update members m set cpp_fee_status = f.status, cpp_fee_note = f.note, cpp_fee_as_of = '2026-11-23'
from cpp_fee_sheet f where f.member_id = m.id;

-- CPP members (not prospects) who are not on the sheet are not being billed the $60/mo fee.
update members set cpp_fee_status = 'not_billed', cpp_fee_as_of = '2026-11-23'
where role = 'member' and cpp_status <> 'prospect' and cpp_fee_status is null;

do $mig$
declare a int; b int; c int;
begin
  select count(*) filter (where member_id is not null), count(*) filter (where member_id is null) into a, b from cpp_fee_sheet;
  select count(*) into c from members where cpp_fee_status = 'not_billed';
  raise notice '[118] CPP fee sheet: % rows matched, % unmatched; % members not billed', a, b, c;
end $mig$;
