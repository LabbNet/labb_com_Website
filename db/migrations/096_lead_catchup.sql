-- Every website form now adds the person to their group's campaign. One-time catch-up for leads already in:
-- the app adds any who aren't in their campaign yet (lib/sequences.ts runLeadCatchUp).
insert into site_settings (key, value) values ('lead_catchup_2026_12_01', 'pending') on conflict (key) do nothing;
