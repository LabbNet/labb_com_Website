-- CPP budget: what Labb spends on the Channel Partner Program, line by line, and the share of each that is CPP.
-- Superadmin only. CPP members see totals only, and only once the budget is published.
create table if not exists cpp_budget_items (
  id          serial primary key,
  label       text not null,
  category    text not null default 'other' check (category in ('staff', 'marketing', 'software', 'services', 'events', 'other')),
  amount_cents bigint not null default 0 check (amount_cents >= 0),
  period      text not null default 'month' check (period in ('month', 'year')),
  share_pct   numeric(5,2) not null default 100 check (share_pct >= 0 and share_pct <= 100),
  per_member  boolean not null default false,  -- the amount is per active CPP member (e.g. a per-member vendor fee)
  note        text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
insert into cpp_budget_items (label, category, amount_cents, period, share_pct, per_member, note)
select * from (values
  ('Dean Geralts, salary', 'staff', 0::bigint, 'year', 100::numeric, false, 'Enter annual salary'),
  ('Kelly Ramsey, salary', 'staff', 0, 'year', 100, false, 'Enter annual salary'),
  ('James Ramsey, salary', 'staff', 0, 'year', 25, false, 'Enter annual salary'),
  ('Angela Ramsey, salary', 'staff', 0, 'year', 50, false, 'Enter annual salary'),
  ('Marketing materials', 'marketing', 0, 'month', 100, false, 'Brochures, guidebooks, printing'),
  ('Email marketing', 'marketing', 0, 'month', 100, false, null),
  ('Aligned', 'services', 6000, 'month', 100, true, '$60 a month per CPP member')
) v(label, category, amount_cents, period, share_pct, per_member, note)
where not exists (select 1 from cpp_budget_items);
insert into site_settings (key, value) values ('cpp_member_fee_cents', '6000') on conflict (key) do nothing;
