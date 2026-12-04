-- San Antonio, TX drug testing companies (research list, 2026-12-04), onto Clinic locations (not opted in);
-- those with an email receive Clinics emails. Each one also gets a CRM record: website, a "san antonio" tag and a
-- note with what is known. Fastest Labs locations are left out. Contacts already on file (same email, or
-- same company + address + ZIP for places with no email) are left as they are. A summary is printed to the
-- deploy log.
--
-- Places with no street address (mobile or out-of-town services) are stored with no ZIP, so they stay out
-- of the Quick Test collection site finder. Analytical Group is hidden from Quick Test until it is
-- confirmed to do drug testing.
create temp table sa_clinics (
  email text, first_name text, last_name text, company text, address text, city text, state text, zip text,
  phone text, website text, note text, qt_hidden boolean
) on commit drop;

insert into sa_clinics values
-- With an email
('safrontoffice@reditesting.com', null, null, 'RediTesting San Antonio', '3355 Cherry Ridge St Ste 202', 'San Antonio', 'TX', '78230', '(210) 340-9992', 'reditesting.com', 'Email from their contact page. Formerly ARCpoint; City of San Antonio after-hours testing vendor. Quest preferred site.', false),
('mhudson@drugtestsat.com', null, 'Hudson', 'Drug Test San Antonio (Employers Choice Testing LLC)', '3859 E Southcross Blvd Ste B', 'San Antonio', 'TX', '78222', '(210) 399-2980', 'drugtestsat.com', 'Email from their website. Collection site plus a TDLR-listed DOT consortium/TPA. Quest preferred site.', false),
('jerry.gallegos@genesisdrugtesting.com', 'Jerry', 'Gallegos', 'Genesis Drug Testing', '2000 SE Loop 410 Ste 127', 'San Antonio', 'TX', '78220', '(210) 337-0017', null, 'Collection site. Also has Laredo and Pleasanton locations.', false),
('david@texasdrugscreens.com', 'David', null, 'Texas Drug Screens, Inc', '2411 NE Loop 410 Ste 108', 'San Antonio', 'TX', '78217', '(210) 803-7016', null, 'Collection site; USDTL collector.', false),
('cassey@texasdrugscreens.com', 'Cassey', null, 'Texas Drug Screens, Inc', '2411 NE Loop 410 Ste 108', 'San Antonio', 'TX', '78217', '(210) 803-7016', null, 'Collection site; USDTL collector. Public records list Casey Douglass as authorized official.', false),
('keeton@adependabledrugtest.com', 'Keeton', null, 'A Dependable Drug Testing', '3670 S Loop 1604 E', 'San Antonio', 'TX', '78264', '(210) 626-9540', null, 'Collection site. Related listing: (210) 633-0413, 14050 Southton Rd, Elmendorf.', false),
('alexandria@adependabledrugtest.com', 'Alexandria', null, 'A Dependable Drug Testing', '3670 S Loop 1604 E', 'San Antonio', 'TX', '78264', '(210) 626-9540', null, 'Collection site.', false),
('stacey@adependabledrugtest.com', 'Stacey', null, 'A Dependable Drug Testing', '3670 S Loop 1604 E', 'San Antonio', 'TX', '78264', '(210) 626-9540', null, 'Collection site.', false),
('reanna@adependabledrugtest.com', 'Reanna', null, 'A Dependable Drug Testing', '3670 S Loop 1604 E', 'San Antonio', 'TX', '78264', '(210) 626-9540', null, 'Collection site.', false),
('andrew.crimmins@integratedscreening.com', 'Andrew', 'Crimmins', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening. BBB accredited.', false),
('edwin.medearis@integratedscreening.com', 'Edwin', 'Medearis', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('sonia.orellana@integratedscreening.com', 'Sonia', 'Orellana', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('pedro.hercules@integratedscreening.com', 'Pedro', 'Hercules', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('jose.sandoval@integratedscreening.com', 'Jose', 'Sandoval', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('carla.castillo@integratedscreening.com', 'Carla', 'Castillo', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('jeff.collins@integratedscreening.com', 'Jeff', 'Collins', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('alejandro.gutierrez@integratedscreening.com', 'Alejandro', 'Gutierrez', 'Integrated Screening Partners', '3617 Broadway Ste 501', 'San Antonio', 'TX', '78209', '(210) 605-3319', null, 'Employment screening.', false),
('jay@patriotdrugtesting.com', 'Jay', null, 'Patriot Safety and Services', '300 Convent St Ste 1330', 'San Antonio', 'TX', '78205', '(432) 253-8958', null, 'Drug testing. Serves Bexar and Midland counties.', false),
('kelsei@patriotdrugtesting.com', 'Kelsei', null, 'Patriot Safety and Services', '300 Convent St Ste 1330', 'San Antonio', 'TX', '78205', '(432) 253-8958', null, 'Drug testing. Serves Bexar and Midland counties.', false),
('jim@patriotdrugtesting.com', 'Jim', null, 'Patriot Safety and Services', '300 Convent St Ste 1330', 'San Antonio', 'TX', '78205', '(432) 253-8958', null, 'Drug testing. Serves Bexar and Midland counties.', false),
('ken@patriotdrugtesting.com', 'Ken', null, 'Patriot Safety and Services', '300 Convent St Ste 1330', 'San Antonio', 'TX', '78205', '(432) 253-8958', null, 'Drug testing. Serves Bexar and Midland counties.', false),
('diamond@patriotdrugtesting.com', 'Diamond', null, 'Patriot Safety and Services', '300 Convent St Ste 1330', 'San Antonio', 'TX', '78205', '(432) 253-8958', null, 'Drug testing. Serves Bexar and Midland counties.', false),
-- No email yet: stored as places
(null, null, null, 'Canopy Employment Screenings', '2406 Commercial Ave Ste 111', 'San Antonio', 'TX', '78221', '(210) 928-9025', 'cescreenings.com', 'Employment screening; HQ in Conway, AR. Other SA listings: 3617 Broadway Ste 501; 5714 NW Loop 410 Ste 500. BBB A+ accredited. No email published.', false),
(null, 'Harvey', 'MacFenerstein', 'Analytical Tox Lab Corp', '4115 Medical Dr Ste 500', 'San Antonio', 'TX', '78229', '(210) 696-7258', null, 'Toxicology lab, about 3 employees. President: Dr. Harvey MacFenerstein. No email published.', false),
(null, null, null, 'Texas Safety Testing', '510 Med Ct Ste 207', 'San Antonio', 'TX', '78258', '(210) 545-2001', null, 'Collection site. Quest preferred site. No email found.', false),
(null, null, null, 'Alamo Drug Testing Services', '88 Briggs Ave Ste 220', 'San Antonio', 'TX', '78224', null, null, 'Collection site. Quest preferred site. No email or phone found.', false),
(null, null, null, 'Alamo City Health & Safety', '7400 Blanco Rd Ste 125', 'San Antonio', 'TX', '78216', '(210) 366-4357', 'alamocityhealthandsafety.com', 'Occupational health clinic. No email found (website was down when checked).', false),
(null, null, null, 'Recovery Monitoring Solutions', '2614 W Commerce St Ste 100', 'San Antonio', 'TX', '78207', '(210) 229-1495', 'recoveryms.com', 'Criminal justice monitoring and testing, corrections-focused; HQ Dallas. Email format reportedly first.last@recoveryms.com (unverified). LabbPO prospect.', false),
(null, null, null, 'Treatment Associates', '701 San Pedro Ave', 'San Antonio', 'TX', '78212', '(210) 212-4853', null, 'Treatment plus drug testing. No email published.', false),
(null, null, null, 'A & D Test Inc', '4522 Fredericksburg Rd', 'San Antonio', 'TX', '78201', '(210) 977-9595', null, 'Collection site. No email found.', false),
(null, null, null, 'Alpha Testing', '12706 O''Connor Rd', 'San Antonio', 'TX', '78233', '(210) 233-6937', null, 'Drug testing. No email found.', false),
(null, null, null, 'Hair Follicle Drug Testing Center', '8601 Village Dr', 'San Antonio', 'TX', '78217', '(210) 280-8800', null, 'Collection site. No email found.', false),
(null, null, null, 'Analytical Group', '950 Isom Rd', 'San Antonio', 'TX', '78216', '(210) 822-7701', null, 'Lab; may be a general analytical lab, verify drug testing scope. Hidden from Quick Test until confirmed. No email found.', true),
(null, null, null, 'Sentry Drug & Background Screeners', 'Mobile service (no street address)', 'San Antonio', 'TX', null, '(830) 522-2288', null, 'Mobile on-site drug testing, pre-employment and background screening, paternity testing. No email found.', false),
(null, null, null, 'JZR Safety Services Inc.', 'No street address on file', 'Laredo', 'TX', null, '(956) 237-7155', null, 'DOT/OSHA safety consulting plus drug and alcohol testing; Laredo-based, serves San Antonio. BBB A+ accredited. No email found.', false),
(null, null, null, 'Full Armor Security & Investigations', 'No street address on file', 'San Antonio', 'TX', null, '(210) 373-5387', null, 'Drug testing (ZIP 78224). No email found.', false),
(null, null, null, 'ODL Analytical', 'No street address on file', 'San Antonio', 'TX', null, '(210) 251-3204', null, 'Drug testing (ZIP 78217). No email found.', false);

do $$
declare total int; added int; batch_name text := 'San Antonio drug testing research (2026-12-04)';
begin
  select count(*) into total from sa_clinics;

  insert into contact_imports (email, first_name, last_name, company, address, city, state, zip, phone, source, batch, list, status, assigned_at, qt_hidden)
  select lower(s.email), s.first_name, s.last_name, s.company, s.address, s.city, s.state, s.zip, s.phone,
    'other', batch_name, 'clinic-locations', 'assigned', now(), s.qt_hidden
  from sa_clinics s
  where (s.email is not null and not exists (select 1 from contact_imports c where lower(c.email) = lower(s.email)))
     or (s.email is null and not exists (select 1 from contact_imports c where c.email is null
          and lower(c.company) = lower(s.company) and lower(c.address) = lower(s.address) and coalesce(c.zip, '') = coalesce(s.zip, '')))
  on conflict do nothing;
  get diagnostics added = row_count;

  -- CRM records for the rows just added: website, tag, and a note with what is known.
  create temp table sa_keys on commit drop as
  select case when c.email is not null then lower(c.email) else 'loc:' || c.id end as key, s.website, s.note
  from contact_imports c
  join sa_clinics s on (c.email is not null and lower(c.email) = lower(s.email))
    or (c.email is null and s.email is null and lower(c.company) = lower(s.company) and lower(c.address) = lower(s.address) and coalesce(c.zip, '') = coalesce(s.zip, ''))
  where c.batch = batch_name;

  insert into crm_people (key, tags, website)
  select key, array['san antonio'], website from sa_keys
  on conflict (key) do update set
    tags = (select array(select distinct unnest(crm_people.tags || array['san antonio']))),
    website = coalesce(crm_people.website, excluded.website), updated_at = now();

  insert into crm_activities (key, kind, body)
  select key, 'note', 'Added from San Antonio drug testing research (Dec 2026). ' || note from sa_keys
  where not exists (select 1 from crm_activities a where a.key = sa_keys.key and a.body like 'Added from San Antonio drug testing research%');

  raise notice '[san-antonio import] % in file; % added to Clinic locations; % already on file, left as is', total, added, total - added;
end $$;
