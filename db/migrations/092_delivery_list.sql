-- Delivery companies: a newsletter list of its own (Amazon DSPs and freight partners). Employer newsletter sends
-- include it too. Its contacts count as employers in the CRM, with employer type "Delivery (DSP and AFP)".
alter table contact_imports drop constraint if exists contact_imports_list_check;
alter table contact_imports add constraint contact_imports_list_check check (list in ('employers', 'clinics', 'treatment', 'corrections', 'clinic-locations', 'fastest-labs', 'delivery'));
alter table email_campaigns drop constraint if exists email_campaigns_audience_check;
alter table email_campaigns add constraint email_campaigns_audience_check check (audience in ('cpp', 'employers', 'clinics', 'treatment', 'corrections', 'newsletter', 'fastest-labs', 'clinics-all', 'delivery'));
alter table email_suppressions drop constraint if exists email_suppressions_audience_check;
alter table email_suppressions add constraint email_suppressions_audience_check check (audience in ('cpp', 'employers', 'clinics', 'treatment', 'corrections', 'newsletter', 'sequences', 'all', 'fastest-labs', 'clinics-all', 'delivery'));
