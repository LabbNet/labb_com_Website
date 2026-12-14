-- CPP-only training videos James records and publishes. Hosted on Vimeo (privacy: embed only on labb.com)
-- and shown on the CPP portal's Videos tab.
create table if not exists cpp_videos (
  id           bigserial primary key,
  title        text not null,
  description  text,
  category     text,
  vimeo_id     text not null,
  vimeo_hash   text,
  sort         integer not null default 0,
  published    boolean not null default false,
  created_by   uuid references members(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
