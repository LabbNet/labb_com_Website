-- James, 2026-12-14: anyone with an @fastestlabs.com email, and anyone whose email is on a CPP member account
-- (main or alternate sign-in email; CPP prospects excluded), is an existing client. Their leads never show on
-- the Leads page; their calls show on the Meetings page.
create or replace function lead_email_is_client(e text) returns boolean language sql stable as $$
  select e is not null and (
       split_part(lower(e), '@', 2) = 'fastestlabs.com'
    or exists (select 1 from leads l where lower(l.email) = lower(e) and l.existing_client)
    or exists (select 1 from crm_people p where p.key = lower(e) and p.stage = 'customer')
    or exists (select 1 from members m where m.role = 'member' and m.cpp_status <> 'prospect' and lower(m.email) = lower(e))
    or exists (select 1 from member_emails x join members m on m.id = x.member_id
               where m.role = 'member' and m.cpp_status <> 'prospect' and lower(x.email) = lower(e)))
$$;

create or replace function leads_existing_client_carry() returns trigger language plpgsql as $$
begin
  if not new.existing_client and lead_email_is_client(new.email) then
    new.existing_client := true;
    new.status := 'existing-client';
  end if;
  return new;
end $$;

-- Tag the leads already on the list that match (logged at startup).
insert into site_settings (key, value) values ('existing_client_fl_cpp_2026_12_14', 'pending') on conflict (key) do nothing;
