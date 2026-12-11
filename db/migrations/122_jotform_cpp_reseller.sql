-- Signed Fastest Labs Reseller Agreements from Jotform Sign (June to July 2025), exported to Google Drive,
-- Jotform Signed Contracts, on 2026-12-11. James counts the Fastest Labs Reseller Agreement as a CPP contract.
-- Each is matched to a CPP member by company (a unique match on legal name or clinic), then by the signer's
-- email (main or alternate login email). Matched members get the agreement on their record as a Google Drive
-- link, and their CPP start date moves to the earliest signed agreement. Unmatched agreements are listed on
-- the CPP members admin page.

create table if not exists cpp_jotform_contracts (
  drive_id         text primary key,
  partner_company  text not null,
  partner_email    text not null,
  signer_name      text not null,
  signed_on        date not null,
  drive_url        text not null,
  title            text not null,
  size_bytes       integer not null,
  member_id        uuid references members(id) on delete set null,
  matched_by       text
);

insert into cpp_jotform_contracts (drive_id, partner_company, partner_email, signer_name, signed_on, drive_url, title, size_bytes) values
  ('1YJDLcukOxaMWPa9L1gAxUJ3wpjAp2emA', 'Fastest Labs of Greenville', 'cox@fastestlabs.com', 'Holli Cox', '2025-07-22', 'https://drive.google.com/file/d/1YJDLcukOxaMWPa9L1gAxUJ3wpjAp2emA/view', 'Fastest Labs of Greenville - Fastest Labs Reseller Agreement - 2025-07-22.pdf', 566580),
  ('1hCM-AM6kQ3iRIjenFI3dPTlGBMvkuUdV', 'Fastest Labs of Chattanooga', 'cox@fastestlabs.com', 'Holli Cox', '2025-07-22', 'https://drive.google.com/file/d/1hCM-AM6kQ3iRIjenFI3dPTlGBMvkuUdV/view', 'Fastest Labs of Chattanooga - Fastest Labs Reseller Agreement - 2025-07-22.pdf', 567833),
  ('1_40qGYgr-e3KA8eEsK9SH-wFcJLRbxUD', 'Fastest Labs of Tri Cities', 'holli.cox@fastestlabs.com', 'Holli Cox', '2025-07-09', 'https://drive.google.com/file/d/1_40qGYgr-e3KA8eEsK9SH-wFcJLRbxUD/view', 'Fastest Labs of Tri Cities - Fastest Labs Reseller Agreement - 2025-07-09.pdf', 566851),
  ('1Zu34yRUdvZySzfCuL_XmnQl8wreTlUUZ', 'Fastest Labs of Beaumont-Port Arthur', 'charlie.reeves@fastestlabs.com', 'Charlie Reeves', '2025-07-09', 'https://drive.google.com/file/d/1Zu34yRUdvZySzfCuL_XmnQl8wreTlUUZ/view', 'Fastest Labs of Beaumont-Port Arthur - Fastest Labs Reseller Agreement - 2025-07-09.pdf', 563980),
  ('1onRiHGXEH0AEVjs4U0rV0dqXEwt5bOYT', 'JOCO LABS INC DBA FASTEST LABS OF WEST JACKSONVILLE', 'coveney@fastestlabs.com', 'John Coveney', '2025-07-02', 'https://drive.google.com/file/d/1onRiHGXEH0AEVjs4U0rV0dqXEwt5bOYT/view', 'JOCO LABS INC DBA FASTEST LABS OF WEST JACKSONVILLE - Fastest Labs Reseller Agreement - 2025-07-02.pdf', 564737),
  ('1vJ1i5ArOoBmWw6GJYbupfcqi5fGukCzS', 'JOCO LABS INC DBA FASTEST LABS OF SOUTH JACKSONVILLE', 'coveney@fastestlabs.com', 'John Coveney', '2025-07-02', 'https://drive.google.com/file/d/1vJ1i5ArOoBmWw6GJYbupfcqi5fGukCzS/view', 'JOCO LABS INC DBA FASTEST LABS OF SOUTH JACKSONVILLE - Fastest Labs Reseller Agreement - 2025-07-02.pdf', 565964),
  ('1LDDTTdj7Wcp-oICkZWrgz_WVc1_qjsz5', 'URMRK Labs LLC', 'saadman.khan@fastestlabs.com', 'Saadman Khan', '2025-06-29', 'https://drive.google.com/file/d/1LDDTTdj7Wcp-oICkZWrgz_WVc1_qjsz5/view', 'URMRK Labs LLC - Fastest Labs Reseller Agreement - 2025-06-29.pdf', 561377),
  ('11Mn-Y0tMgbh9kS2h1mwJ90XWZ1T6tnk0', 'NAVI LABS LLC', 'deepak.kaushik@fastestlabs.com', 'Deepak Kaushik', '2025-06-27', 'https://drive.google.com/file/d/11Mn-Y0tMgbh9kS2h1mwJ90XWZ1T6tnk0/view', 'NAVI LABS LLC - Fastest Labs Reseller Agreement - 2025-06-27.pdf', 565623),
  ('1wncTX9kEtnD_ySWt1JXDji2oWY6Pzd-S', 'Fastest Labs of Mesquite', 'sn.long@fastestlabs.com', 'Stanley Long', '2025-06-27', 'https://drive.google.com/file/d/1wncTX9kEtnD_ySWt1JXDji2oWY6Pzd-S/view', 'Fastes Labs of Mesquite - Fastest Labs Reseller Agreement - 2025-06-27.pdf', 567587),
  ('1xxzpmO2leYtt0UIn_27_bMrHabVrUXpr', 'Fastest Labs of Wilmington', 'ken.baker@fastestlabs.com', 'Ken Baker', '2025-06-26', 'https://drive.google.com/file/d/1xxzpmO2leYtt0UIn_27_bMrHabVrUXpr/view', 'Fastest Labs of Wilmington - Fastest Labs Reseller Agreement - 2025-06-26.pdf', 564333),
  ('11pBCY_UbkCugEVQx-hvWBSjsy-sSG5sH', 'Fastest Labs Houston Ship Channel', 'charlie.reeves@fastestlabs.com', 'Charlie Reeves', '2025-06-26', 'https://drive.google.com/file/d/11pBCY_UbkCugEVQx-hvWBSjsy-sSG5sH/view', 'Fastlabs - Houston Ship Channel - Fastest Labs Reseller Agreement - 2025-06-26.pdf', 566505),
  ('12ai3yjPkKHG2rACCS3GLt72byODAo9-d', 'Fastest Labs of Glenarden', 'eric.cash@fastestlabs.com', 'Eric Cash', '2025-06-23', 'https://drive.google.com/file/d/12ai3yjPkKHG2rACCS3GLt72byODAo9-d/view', 'Fastest Labs of Glenarden - Fastest Labs Reseller Agreement - 2025-06-23.pdf', 563836)
on conflict (drive_id) do nothing;

-- 1. Company name = member legal name or clinic, only where exactly one member matches. Done first because some
--    signers (Holli Cox, Charlie Reeves, John Coveney) signed for several locations with one email.
with norm as (
  select id, regexp_replace(lower(coalesce(legal_name, '')), '[^a-z0-9]', '', 'g') as ln,
             regexp_replace(lower(coalesce(clinic, '')), '[^a-z0-9]', '', 'g') as cl
  from members where role = 'member'
), cand as (
  select j.drive_id, n.id
  from cpp_jotform_contracts j join norm n
    on regexp_replace(lower(j.partner_company), '[^a-z0-9]', '', 'g') in (n.ln, n.cl)
  where j.member_id is null and length(regexp_replace(lower(j.partner_company), '[^a-z0-9]', '', 'g')) >= 4
), uniq as (
  select drive_id, min(id::text)::uuid as id from cand group by drive_id having count(distinct id) = 1
)
update cpp_jotform_contracts j set member_id = u.id, matched_by = 'company'
from uniq u where j.drive_id = u.drive_id;

-- 2. Signer email = member's main email.
update cpp_jotform_contracts j set member_id = m.id, matched_by = 'email'
from members m
where j.member_id is null and m.role = 'member' and lower(trim(m.email)) = lower(j.partner_email);

-- 3. Signer email = one of the member's alternate login emails.
update cpp_jotform_contracts j set member_id = m.id, matched_by = 'alt_email'
from member_emails e join members m on m.id = e.member_id and m.role = 'member'
where j.member_id is null and lower(trim(e.email)) = lower(j.partner_email);

-- Put each matched agreement on the member's record (once).
insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
select j.member_id, j.title, 'application/pdf', j.size_bytes, null, j.drive_url,
       'Fastest Labs Reseller Agreement, signed in Jotform Sign on ' || to_char(j.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive',
       j.signed_on::timestamptz + interval '12 hours'
from cpp_jotform_contracts j
where j.member_id is not null
  and not exists (select 1 from member_contracts c where c.member_id = j.member_id and c.external_url = j.drive_url);

-- CPP start date = earliest signed agreement (moves back only; a later Jotform date never moves it forward).
with first_signed as (
  select member_id, min(signed_on) as d from cpp_jotform_contracts where member_id is not null group by member_id
), changed as (
  update members m set cpp_start_date = f.d
  from first_signed f
  where m.id = f.member_id and (m.cpp_start_date is null or m.cpp_start_date > f.d)
  returning m.id, f.d
)
insert into member_events (member_id, event, detail)
select id, 'cpp_start_date', to_char(d, 'YYYY-MM-DD') from changed;

insert into member_events (member_id, event, detail)
select member_id, 'contract_jotform', count(*) || ' signed Fastest Labs Reseller Agreement(s) from Jotform Sign linked from Google Drive'
from cpp_jotform_contracts where member_id is not null group by member_id;

do $mig$
declare a int; b int; c int;
begin
  select count(*) filter (where member_id is not null), count(*) filter (where member_id is null), count(distinct member_id) into a, b, c from cpp_jotform_contracts;
  raise notice '[122] Jotform Reseller agreements: % matched to % members, % unmatched', a, c, b;
end $mig$;
