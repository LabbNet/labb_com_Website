-- New quote system. Every new quote is drawn by the built-in design (cover page, provider information, software,
-- rapid test kits, services, contracts, summary) instead of an HTML template. Quotes made before this keep their
-- stored HTML (design 'v1'), so what a client already saw or signed never changes.
alter table sales_quotes add column if not exists design text not null default 'v1';
alter table sales_quotes alter column design set default 'v2';
-- Software on the quote (Labb Station or LabbHR) and the kind of prospect, which picks the wording.
alter table sales_quotes add column if not exists platform text not null default 'station';
alter table sales_quotes add column if not exists prospect text not null default 'employer';
alter table sales_quotes drop constraint if exists sales_quotes_platform_check;
alter table sales_quotes add constraint sales_quotes_platform_check check (platform in ('station', 'hr'));
alter table sales_quotes drop constraint if exists sales_quotes_prospect_check;
alter table sales_quotes add constraint sales_quotes_prospect_check check (prospect in ('clinic', 'employer', 'other'));
update sales_quotes set platform = case when kind = 'employer' then 'hr' else 'station' end,
  prospect = case when kind = 'clinic' then 'clinic' when kind = 'employer' then 'employer' else 'other' end;
-- CPP member quotes: the member's company details for Provider information (company, address, contact, about).
alter table sales_quotes add column if not exists provider jsonb;
-- The contracts the client accepted, fixed when they sign: [{id, title, version, sha256}].
alter table sales_quotes add column if not exists signed_contracts jsonb;
-- CPP member quotes show MSRP, the discount and the client price.
alter table sales_quote_items add column if not exists msrp_cents integer;
alter table sales_quote_items drop constraint if exists sales_quote_items_msrp_check;
alter table sales_quote_items add constraint sales_quote_items_msrp_check check (msrp_cents is null or msrp_cents >= 0);

-- Contract library: agreements Labb uploads once and attaches to quotes (Section 5).
-- audience: who can put it on a quote. auto_rule: added by itself when the quote includes that.
-- A new version is a new row; a retired contract is made inactive, never deleted, so signed quotes keep their file.
create table if not exists quote_contracts (
  id           bigserial primary key,
  title        text not null,
  version      text not null default '1.0',
  filename     text not null,
  content_type text not null default 'application/pdf',
  size_bytes   integer not null,
  data         bytea not null,
  sha256       text not null,
  audience     text not null default 'both' check (audience in ('both', 'labb', 'cpp')),
  auto_rule    text not null default '' check (auto_rule in ('', 'station', 'hr', 'kits', 'services', 'cpp-billing')),
  active       boolean not null default true,
  uploaded_by  uuid references members(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
-- Per quote: contracts added by hand ('add'), or automatic ones taken off ('remove').
create table if not exists sales_quote_contracts (
  quote_id    bigint not null references sales_quotes(id) on delete cascade,
  contract_id bigint not null references quote_contracts(id) on delete cascade,
  mode        text not null check (mode in ('add', 'remove')),
  primary key (quote_id, contract_id)
);

-- The HTML quote templates are retired: new quotes don't use them.
update quote_templates set active = false;
