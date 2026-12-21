-- One-time read-only diagnostic (2026-12-21): John McLannen sign-in and password reset. No changes.
insert into site_settings (key, value) values ('login_check_mclannen_2026_12_21', 'pending') on conflict (key) do nothing;
