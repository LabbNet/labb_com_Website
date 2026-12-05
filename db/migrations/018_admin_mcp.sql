-- Admin MCP: cross-channel admin audit log, OAuth 2.1 server state for Claude connectors, and
-- approval-gated pending actions. Tokens and codes are stored only as SHA-256 hex.

-- One row per admin write, from the web admin or from Claude.
create table if not exists admin_events (
  id          bigserial primary key,
  actor_id    uuid references members(id) on delete set null,
  actor_name  text not null,
  channel     text not null check (channel in ('web', 'claude')),
  entity      text not null,
  entity_id   text,
  action      text not null,
  detail      text,
  created_at  timestamptz default now()
);
create index if not exists admin_events_entity_idx on admin_events (entity, entity_id, created_at desc);

-- Dynamically registered OAuth clients (Claude connectors, Claude Code).
create table if not exists oauth_clients (
  id             text primary key,
  name           text not null,
  redirect_uris  text[] not null,
  created_at     timestamptz default now()
);

-- Authorization codes: 5 minutes, single use, bound to a PKCE S256 challenge and to the member's
-- session_version at issue. `family` is the token family the exchange issues, so a replayed code can
-- revoke what it already produced.
create table if not exists oauth_codes (
  code_hash        text primary key,
  client_id        text references oauth_clients(id) on delete cascade,
  member_id        uuid references members(id) on delete cascade,
  redirect_uri     text not null,
  code_challenge   text not null,
  scope            text,
  session_version  int not null,
  family           uuid not null,
  expires_at       timestamptz not null,
  used_at          timestamptz
);

-- Access (1 hour) and refresh (30 days) tokens, bound to the member's session_version.
create table if not exists oauth_tokens (
  id               bigserial primary key,
  token_hash       text unique not null,
  kind             text check (kind in ('access', 'refresh')),
  client_id        text references oauth_clients(id) on delete cascade,
  member_id        uuid references members(id) on delete cascade,
  session_version  int not null,
  family           uuid not null,
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  last_used_at     timestamptz,
  created_at       timestamptz default now()
);
create index if not exists oauth_tokens_member_idx on oauth_tokens (member_id);

-- High-impact changes requested from Claude wait here until the same admin approves them on the web.
create table if not exists admin_pending_actions (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid not null references members(id) on delete cascade,
  tool        text not null,
  input       jsonb not null,
  summary     text not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'cancelled', 'failed', 'expired')),
  result      text,
  created_at  timestamptz default now(),
  expires_at  timestamptz not null,
  decided_at  timestamptz
);
