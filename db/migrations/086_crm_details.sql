-- CRM record details that aren't on a contact or lead: employer type (industry), job title, website, size.
alter table crm_people add column if not exists industry text;
alter table crm_people add column if not exists title text;
alter table crm_people add column if not exists website text;
alter table crm_people add column if not exists employees text;
alter table crm_people add column if not exists locations text;
