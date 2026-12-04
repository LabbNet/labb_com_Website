-- High priority contacts can be emailed from the Email page, only when that list is chosen.
alter table email_campaigns drop constraint if exists email_campaigns_audience_check;
alter table email_campaigns add constraint email_campaigns_audience_check check (audience in ('cpp', 'employers', 'clinics', 'treatment', 'corrections', 'newsletter', 'fastest-labs', 'clinics-all', 'delivery', 'priority'));
alter table email_suppressions drop constraint if exists email_suppressions_audience_check;
alter table email_suppressions add constraint email_suppressions_audience_check check (audience in ('cpp', 'employers', 'clinics', 'treatment', 'corrections', 'newsletter', 'sequences', 'all', 'fastest-labs', 'clinics-all', 'delivery', 'priority'));
