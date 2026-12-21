-- One-time read-only diagnostic (2026-12-21): broader search for John McLannen's account. No changes.
insert into site_settings (key, value) values ('login_check_mclannen2_2026_12_21', 'pending') on conflict (key) do nothing;
