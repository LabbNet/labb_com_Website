-- Link signed CPP agreements (PandaDoc and Jotform) that didn't match a member automatically,
-- where the signer is clearly an existing CPP member under a different email or company name.
-- Each pair: agreement signer email -> member's email on labb.com.
with pairs(signer, member_email) as (values
  ('angela.q@fastestlabs.com', 'quaye@fastestlabs.com'),               -- Fastest Labs of Glendale -> Angela Bazemore Quaye (175AZ)
  ('glotzbach@fastestlabs.com', 'kim@fastestlabs.com'),                -- G Six Corporation(s) -> Brent & Kim Glotzbach (418KY)
  ('zeeshan.t@fastestlabs.com', 'drugtestnwchicago@fastestlabs.com'),  -- Fastest Labs of NW -> Zeeshaun Tejani (135IL)
  ('james.d@fastestlabs.com', 'lindsay.benesek@fastestlabs.com'),      -- SDC LLC / SDC Ventures -> James Dyke & Lindsey Benesek (409VA, 410VA)
  ('john.mclellan@fastestlabs.com', 'dewitte.stewart@fastestlabs.com'),-- StewMac Holdings -> John Mclellan & DeWitte Stewart (552TX)
  ('danielle.mcnichol@fastestlabs.com', 'johnny.mcnichol@fastestlabs.com'), -- Fastest Legacy LLC -> John & Danielle McNichol (495PA, 497PA)
  ('williams.tylerjl@gmail.com', 'tyler.williams@fastestlabs.com'),    -- StatMed Analysis -> Tyler Williams (472MI)
  ('holli.cox@fastestlabs.com', 'cox@fastestlabs.com'),                -- Fastest Labs of Tri Cities -> John & Holli Cox (399TN, 400TN)
  ('southbaltimore@fastestlabs.com', 'lisa.moon@fastestlabs.com'),     -- KLM Solutions LLC -> Kevin & Lisa Moon (486MD)
  ('bmassoletti@gmail.com', 'brad.massoletti@labb.com')                -- JJB Solutions LLC -> Brad Massoletti
), m as (
  select p.signer, mm.id from pairs p join members mm on lower(mm.email) = p.member_email and mm.role = 'member'
)
update cpp_pandadoc_contracts c set member_id = m.id, matched_by = 'admin review'
from m where c.member_id is null and lower(c.partner_email) = m.signer;

with pairs(signer, member_email) as (values
  ('holli.cox@fastestlabs.com', 'cox@fastestlabs.com')
), m as (
  select p.signer, mm.id from pairs p join members mm on lower(mm.email) = p.member_email and mm.role = 'member'
)
update cpp_jotform_contracts c set member_id = m.id, matched_by = 'admin review'
from m where c.member_id is null and lower(c.partner_email) = m.signer;

-- Also match by alternate sign-in emails on member logins.
update cpp_pandadoc_contracts c set member_id = e.member_id, matched_by = 'alternate email'
from member_emails e join members mm on mm.id = e.member_id and mm.role = 'member'
where c.member_id is null and lower(c.partner_email) = lower(e.email);
update cpp_jotform_contracts c set member_id = e.member_id, matched_by = 'alternate email'
from member_emails e join members mm on mm.id = e.member_id and mm.role = 'member'
where c.member_id is null and lower(c.partner_email) = lower(e.email);

-- Put newly matched agreements on the member's record (once), set the start date to the first signed one.
insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
select p.member_id, p.title, 'application/pdf', p.size_bytes, null, p.drive_url,
       'Signed in PandaDoc on ' || to_char(p.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive', p.signed_on::timestamptz + interval '12 hours'
from cpp_pandadoc_contracts p
where p.member_id is not null and not exists (select 1 from member_contracts c where c.member_id = p.member_id and c.external_url = p.drive_url);
insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
select j.member_id, j.title, 'application/pdf', j.size_bytes, null, j.drive_url,
       'Fastest Labs Reseller Agreement signed in Jotform Sign on ' || to_char(j.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive', j.signed_on::timestamptz + interval '12 hours'
from cpp_jotform_contracts j
where j.member_id is not null and not exists (select 1 from member_contracts c where c.member_id = j.member_id and c.external_url = j.drive_url);

with first_signed as (
  select member_id, min(d) as d from (
    select member_id, signed_on as d from cpp_pandadoc_contracts where member_id is not null
    union all select member_id, signed_on from cpp_jotform_contracts where member_id is not null) x group by member_id
), changed as (
  update members m set cpp_start_date = f.d
  from first_signed f where m.id = f.member_id and (m.cpp_start_date is null or m.cpp_start_date > f.d)
  returning m.id, f.d
)
insert into member_events (member_id, event, detail)
select id, 'cpp_start_date', 'Set to ' || to_char(d, 'FMMonth FMDD, YYYY') || ' from the first signed CPP agreement' from changed;

insert into member_events (member_id, event, detail)
select member_id, 'contract_pandadoc', count(*) || ' signed agreement(s) linked from Google Drive after review'
from (select member_id from cpp_pandadoc_contracts where matched_by in ('admin review', 'alternate email')
      union all select member_id from cpp_jotform_contracts where matched_by in ('admin review', 'alternate email')) x
group by member_id;
