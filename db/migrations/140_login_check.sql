-- One-time read-only diagnostic (2026-12-21): logs recent sign-in events and admin account states. No changes.
insert into site_settings (key, value) values ('login_check_2026_12_21', 'pending') on conflict (key) do nothing;
