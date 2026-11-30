-- Billing record captured on the quote before the client can sign: billing email, phone and address,
-- plus a shipping address when it differs.
alter table sales_quotes add column if not exists billing jsonb;
