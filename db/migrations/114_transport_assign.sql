-- Assign the transportation sequence to DSPs, freight partners and transportation employers (see runTransportAssign).
insert into site_settings (key, value) values ('transport_assign_2026_12_09', 'pending') on conflict (key) do nothing;
