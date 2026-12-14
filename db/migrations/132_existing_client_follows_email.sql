-- "Existing client" follows the person, not one lead record. A new lead from an email that is already an
-- existing client (on any lead, or CRM stage Customer) comes in tagged, so it never shows on the Leads page.
create or replace function leads_existing_client_carry() returns trigger language plpgsql as $$
begin
  if not new.existing_client and new.email is not null and (
       exists (select 1 from leads l where lower(l.email) = lower(new.email) and l.existing_client)
    or exists (select 1 from crm_people p where p.key = lower(new.email) and p.stage = 'customer')) then
    new.existing_client := true;
    new.status := 'existing-client';
  end if;
  return new;
end $$;
drop trigger if exists leads_existing_client_carry on leads;
create trigger leads_existing_client_carry before insert on leads for each row execute function leads_existing_client_carry();

-- One-time cleanup of leads already on the list (run at startup so the count is logged).
insert into site_settings (key, value) values ('existing_client_backfill_2026_12_14', 'pending') on conflict (key) do nothing;
