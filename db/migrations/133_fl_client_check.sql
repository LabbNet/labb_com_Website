-- One-time read-only check (logged at startup): Fastest Labs leads still on the Leads page and their tag history.
insert into site_settings (key, value) values ('fl_client_check_2026_12_14', 'pending') on conflict (key) do nothing;
