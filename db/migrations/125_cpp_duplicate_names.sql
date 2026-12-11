-- CPP members with the same name are offered for merging on the CPP list. "Not the same" hides a name.
create table if not exists cpp_not_duplicates (
  name_key      text primary key,
  dismissed_by  uuid references members(id) on delete set null,
  dismissed_at  timestamptz not null default now()
);
