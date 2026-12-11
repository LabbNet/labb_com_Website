-- Signed 2025 Fastest Labs Distributor Agreements (Franchise-Reseller) count as CPP contracts.
-- Linked from Google Drive (Partner and Vendor Agreements) onto the matching member's Contracts.
with docs(member_email, title, url, size_bytes, signed_on) as (values
  ('quaye@fastestlabs.com', '2025-02-28 Fastest Labs Distributor Agreement - Glendale 175AZ.pdf',
   'https://drive.google.com/file/d/1uCGdjsS3rjr42HjP8LAddF1n3vRkj38j/view', 674496, date '2025-02-28'),
  ('spencer.d@fastestlabs.com', '2025-02-20 Fastest Labs Distributor Agreement - Draper 171UT.pdf',
   'https://drive.google.com/file/d/1J3MaJa-gNPXPcVh40WLPVYPFa5M9uCNj/view', 677319, date '2025-02-20')
), m as (
  select d.*, mm.id as member_id from docs d join members mm on lower(mm.email) = d.member_email and mm.role = 'member'
), ins as (
  insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
  select member_id, title, 'application/pdf', size_bytes, null, url,
         'Fastest Labs Distributor Agreement (Franchise-Reseller) signed ' || to_char(signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive',
         signed_on::timestamptz + interval '12 hours'
  from m where not exists (select 1 from member_contracts c where c.member_id = m.member_id and c.external_url = m.url)
  returning member_id, filename
)
insert into member_events (member_id, event, detail)
select member_id, 'contract_pandadoc', 'Linked ' || filename || ' from Google Drive' from ins;

-- CPP start date moves back to the earliest signed agreement.
with docs(member_email, signed_on) as (values ('quaye@fastestlabs.com', date '2025-02-28'), ('spencer.d@fastestlabs.com', date '2025-02-20')),
changed as (
  update members m set cpp_start_date = d.signed_on
  from docs d where lower(m.email) = d.member_email and m.role = 'member' and (m.cpp_start_date is null or m.cpp_start_date > d.signed_on)
  returning m.id, d.signed_on
)
insert into member_events (member_id, event, detail)
select id, 'cpp_start_date', 'Set to ' || to_char(signed_on, 'FMMonth FMDD, YYYY') || ' from the signed Distributor Agreement' from changed;
