-- More than one contact on a lead (CPP members asked for this). The lead's own name, email and phone stay the
-- primary contact; these are the additional people at the same organization. "Make primary" swaps them.
create table if not exists lead_contacts (
  id          bigserial primary key,
  lead_id     bigint not null references leads(id) on delete cascade,
  first_name  text,
  last_name   text,
  title       text,
  email       text,
  phone       text,
  added_by    uuid references members(id) on delete set null,
  added_by_name text,
  created_at  timestamptz not null default now()
);
create index if not exists lead_contacts_lead_idx on lead_contacts (lead_id);
create index if not exists lead_contacts_email_idx on lead_contacts (lower(email));

-- The existing-client rule also covers additional contacts on an existing client's lead.
create or replace function lead_email_is_client(e text) returns boolean language sql stable as $$
  select e is not null and (
       split_part(lower(e), '@', 2) = 'fastestlabs.com'
    or exists (select 1 from leads l where lower(l.email) = lower(e) and l.existing_client)
    or exists (select 1 from lead_contacts c join leads l on l.id = c.lead_id where lower(c.email) = lower(e) and l.existing_client)
    or exists (select 1 from crm_people p where p.key = lower(e) and p.stage = 'customer')
    or exists (select 1 from members m where m.role = 'member' and m.cpp_status <> 'prospect' and lower(m.email) = lower(e))
    or exists (select 1 from member_emails x join members m on m.id = x.member_id
               where m.role = 'member' and m.cpp_status <> 'prospect' and lower(x.email) = lower(e)))
$$;
