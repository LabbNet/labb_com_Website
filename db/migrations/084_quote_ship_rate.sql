-- Shipping rate per box of test kits, fixed on each quote. Quotes already signed before shipping was
-- added keep the total the client agreed to (no shipping).
alter table sales_quotes add column if not exists ship_per_box int not null default 1476;
update sales_quotes set ship_per_box = 0 where signed_at is not null and signed_at < '2026-11-30 15:20:00+00';
