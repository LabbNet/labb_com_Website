import "server-only";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";
import { mcpResource } from "@/lib/oauth-metadata";
import type { Member } from "@/lib/auth";

// OAuth 2.1 authorization server state for Claude connectors: dynamic clients, PKCE (S256) codes and
// rotating refresh tokens. Codes and tokens are 32 random bytes (base64url) and only their SHA-256 hex is
// stored; lookups go through the hash, so raw secrets are never string-compared in JS.
// Does not import lib/auth at runtime, so it loads outside a Next request scope.

export type TokenPair = { access_token: string; refresh_token: string; token_type: "Bearer"; expires_in: 3600 };
type Grant = TokenPair | { error: "invalid_grant" };

const CLAUDE_CALLBACKS = new Set(["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"]);
const MAX_REDIRECT_URIS = 10;
const MAX_CLIENT_NAME = 100;
const MAX_REDIRECT = 512; // per redirect URI, at registration and at authorization
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/; // base64url SHA-256, no padding
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/; // RFC 7636 section 4.1

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const INVALID_GRANT = { error: "invalid_grant" } as const;

const newSecret = () => randomBytes(32).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

// Plain-http loopback redirect, literal form only: lowercase host `localhost` or `127.0.0.1`, optional
// 1-5 digit port, path and query; no userinfo, fragment, whitespace, percent-encoded host or IP shorthand.
const LOOPBACK_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?(\/[^\s#?]*)?(\?[^\s#]*)?$/;
const PRINTABLE_ASCII_RE = /^[\x21-\x7e]+$/;

/**
 * Exact match for Claude's callbacks; otherwise plain http on localhost/127.0.0.1, any port and path, and
 * only if the string is already canonical (the URL parser would serialize it to the same string), so what
 * we store and compare is exactly what a browser would be sent to.
 */
export function redirectAllowed(uri: string): boolean {
  if (typeof uri !== "string") return false;
  if (CLAUDE_CALLBACKS.has(uri)) return true;
  if (!PRINTABLE_ASCII_RE.test(uri)) return false;
  const m = LOOPBACK_RE.exec(uri);
  if (!m) return false;
  let href: string;
  try {
    href = new URL(uri).href;
  } catch {
    return false;
  }
  const hasPath = m[3] !== undefined;
  return href === uri || (!hasPath && m[4] === undefined && href === uri + "/");
}

export async function registerClient(i: {
  client_name?: string;
  redirect_uris: string[];
}): Promise<{ client_id: string; client_name: string; redirect_uris: string[] } | { error: string }> {
  const uris = i?.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    return { error: "redirect_uris must list 1 to 10 URIs." };
  }
  const bad = uris.find((u) => typeof u !== "string" || u.length > MAX_REDIRECT || !redirectAllowed(u));
  if (bad !== undefined) return { error: `Redirect URI not allowed: ${String(bad).slice(0, 200)}` };
  const name = (typeof i.client_name === "string" ? i.client_name.trim() : "").slice(0, MAX_CLIENT_NAME) || "Unnamed client";
  const id = randomUUID();
  await sql()`insert into oauth_clients (id, name, redirect_uris) values (${id}, ${name}, ${uris})`;
  return { client_id: id, client_name: name, redirect_uris: uris };
}

export async function getClient(id: string): Promise<{ id: string; name: string; redirect_uris: string[] } | null> {
  if (typeof id !== "string" || !id) return null;
  const [c] = await sql()<{ id: string; name: string; redirect_uris: string[] }[]>`
    select id, name, redirect_uris from oauth_clients where id = ${id}`;
  return c ?? null;
}

/**
 * A 5-minute, single-use authorization code bound to a PKCE S256 challenge, to the member's current
 * session_version (read here, never taken from the caller) and to a fresh token family. Throws unless the
 * client exists and `redirectUri` is exactly one of its registered URIs and still passes redirectAllowed.
 * Returns the raw code.
 */
export async function createCode(i: {
  clientId: string;
  memberId: string;
  redirectUri: string;
  codeChallenge: string;
  scope?: string;
}): Promise<string> {
  if (!CHALLENGE_RE.test(i.codeChallenge)) throw new Error("code_challenge must be a base64url S256 challenge");
  const client = await getClient(i.clientId);
  if (!client) throw new Error("Unknown client_id");
  if (!client.redirect_uris.includes(i.redirectUri) || !redirectAllowed(i.redirectUri)) {
    throw new Error("redirect_uri is not registered for this client");
  }
  if (typeof i.memberId !== "string" || !UUID_RE.test(i.memberId)) throw new Error("Unknown member");
  const code = newSecret();
  const [row] = await sql()<{ code_hash: string }[]>`
    insert into oauth_codes (code_hash, client_id, member_id, redirect_uri, code_challenge, scope, session_version, family, expires_at)
    select ${hash(code)}, ${client.id}, m.id, ${i.redirectUri}, ${i.codeChallenge}, ${i.scope ?? null}, m.session_version,
           ${randomUUID()}, now() + interval '5 minutes'
    from members m where m.id = ${i.memberId}
    returning code_hash`;
  if (!row) throw new Error("Unknown member");
  return code;
}

function pkceMatches(verifier: string, challenge: string): boolean {
  if (typeof verifier !== "string" || !VERIFIER_RE.test(verifier)) return false;
  const a = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Tx = ReturnType<typeof sql>;
type Eligible = { id: string; session_version: number };

/** The member if still an active admin (optionally with the given session_version). */
async function eligibleMember(db: Tx, memberId: string, sessionVersion?: number): Promise<Eligible | null> {
  const [m] = await db<Eligible[]>`
    select id, session_version from members
    where id = ${memberId} and role = 'admin' and status = 'active'`;
  if (!m) return null;
  if (sessionVersion !== undefined && m.session_version !== sessionVersion) return null;
  return m;
}

async function issuePair(db: Tx, clientId: string, member: Eligible, family: string): Promise<TokenPair> {
  const access = newSecret();
  const refreshToken = newSecret();
  await db`
    insert into oauth_tokens (token_hash, kind, client_id, member_id, session_version, family, expires_at) values
      (${hash(access)}, 'access', ${clientId}, ${member.id}, ${member.session_version}, ${family}, now() + interval '1 hour'),
      (${hash(refreshToken)}, 'refresh', ${clientId}, ${member.id}, ${member.session_version}, ${family}, now() + interval '30 days')`;
  return { access_token: access, refresh_token: refreshToken, token_type: "Bearer", expires_in: 3600 };
}

// postgres.js TransactionSql loses the tagged-template call signature in its types; it is callable at runtime.
function begin<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql().begin((tx) => fn(tx as unknown as Tx)) as Promise<T>;
}

/**
 * Exchange a code for the token family it was bound to at createCode. The code is burned by the same
 * statement that checks it is unused and unexpired, so concurrent exchanges cannot both succeed; any later
 * check failing (client, redirect URI, PKCE, member, session_version) still leaves the code used.
 *
 * Replay: presenting a code that exists, is unexpired and belongs to this client but was already used
 * revokes every token in its family (RFC 6749 section 4.1.2) and returns invalid_grant. On a true race the
 * losing request's UPDATE waits for the winner to commit, then sees the code used and takes this path, so
 * the winner's freshly issued tokens are revoked too: both callers end up without a working token and the
 * client must re-authorize. That is the deliberate, RFC-permitted choice.
 */
export async function exchangeCode(i: { code: string; clientId: string; redirectUri: string; codeVerifier: string }): Promise<Grant> {
  if (typeof i.code !== "string" || !i.code) return INVALID_GRANT;
  const codeHash = hash(i.code);
  return begin(async (tx) => {
    const [code] = await tx<
      { client_id: string; member_id: string; redirect_uri: string; code_challenge: string; session_version: number; family: string }[]
    >`
      update oauth_codes set used_at = now()
      where code_hash = ${codeHash} and used_at is null and expires_at > now()
      returning client_id, member_id, redirect_uri, code_challenge, session_version, family`;
    if (!code) {
      await tx`
        update oauth_tokens set revoked_at = now()
        where family = (
          select family from oauth_codes
          where code_hash = ${codeHash} and used_at is not null and expires_at > now() and client_id = ${i.clientId}
        ) and revoked_at is null`;
      return INVALID_GRANT;
    }
    if (code.client_id !== i.clientId || code.redirect_uri !== i.redirectUri) return INVALID_GRANT;
    if (!pkceMatches(i.codeVerifier, code.code_challenge)) return INVALID_GRANT;
    const member = await eligibleMember(tx, code.member_id, code.session_version);
    if (!member) return INVALID_GRANT;
    const pair = await issuePair(tx, code.client_id, member, code.family);
    const [client] = await tx<{ name: string }[]>`select name from oauth_clients where id = ${code.client_id}`;
    await tx`
      insert into member_events (member_id, actor_id, event, detail, ip)
      values (${member.id}, ${member.id}, 'claude_connected', ${client?.name ?? null}, null)`;
    return pair;
  });
}

/**
 * Rotate a refresh token: the old one is revoked by the statement that checks it is live, and a new pair
 * is issued in the same family. Presenting an already-revoked refresh token revokes the whole family.
 */
export async function refresh(i: { refreshToken: string; clientId: string }): Promise<Grant> {
  if (typeof i.refreshToken !== "string" || !i.refreshToken) return INVALID_GRANT;
  const tokenHash = hash(i.refreshToken);
  const result = await begin(async (tx): Promise<Grant | "reuse"> => {
    const [old] = await tx<{ member_id: string; session_version: number; family: string }[]>`
      update oauth_tokens set revoked_at = now()
      where token_hash = ${tokenHash} and kind = 'refresh' and client_id = ${i.clientId}
        and revoked_at is null and expires_at > now()
      returning member_id, session_version, family`;
    if (!old) {
      const [seen] = await tx<{ revoked: boolean }[]>`
        select revoked_at is not null as revoked from oauth_tokens where token_hash = ${tokenHash} and kind = 'refresh'`;
      return seen?.revoked ? "reuse" : INVALID_GRANT;
    }
    const member = await eligibleMember(tx, old.member_id, old.session_version);
    if (!member) return INVALID_GRANT;
    return issuePair(tx, i.clientId, member, old.family);
  });
  if (result === "reuse") {
    await sql()`
      update oauth_tokens set revoked_at = now()
      where family = (select family from oauth_tokens where token_hash = ${tokenHash}) and revoked_at is null`;
    return INVALID_GRANT;
  }
  return result;
}

/**
 * Bearer check for every MCP request: a live access token whose member is still an active admin with the
 * same session_version as when the token was issued. Re-reads the member on every call.
 */
export async function verifyAccessToken(token: string): Promise<{ member: Member; tokenId: string; clientName: string } | null> {
  if (typeof token !== "string" || !token) return null;
  const [row] = await sql()<{ token_id: string; client_name: string; member_id: string; session_version: number }[]>`
    update oauth_tokens t set last_used_at = now()
    from members m, oauth_clients c
    where t.token_hash = ${hash(token)} and t.kind = 'access' and t.revoked_at is null and t.expires_at > now()
      and m.id = t.member_id and m.role = 'admin' and m.status = 'active' and m.session_version = t.session_version
      and c.id = t.client_id
    returning t.id as token_id, c.name as client_name, t.member_id, t.session_version`;
  if (!row) return null;
  const [m] = await sql()<(Member & { password_hash?: unknown })[]>`
    select * from members
    where id = ${row.member_id} and role = 'admin' and status = 'active' and session_version = ${row.session_version}`;
  if (!m) return null;
  delete m.password_hash;
  return { member: m, tokenId: String(row.token_id), clientName: row.client_name };
}

/** Live Claude connections (token families with an unrevoked, unexpired token) for the Settings page. */
export async function listSessions(
  memberId: string,
): Promise<{ family: string; clientName: string; createdAt: Date; lastUsedAt: Date | null }[]> {
  const rows = await sql()<{ family: string; client_name: string; created_at: Date; last_used_at: Date | null }[]>`
    select t.family, max(c.name) as client_name, min(t.created_at) as created_at, max(t.last_used_at) as last_used_at
    from oauth_tokens t join oauth_clients c on c.id = t.client_id
    where t.member_id = ${memberId}
    group by t.family
    having bool_or(t.revoked_at is null and t.expires_at > now())
    order by min(t.created_at) desc`;
  return rows.map((r) => ({ family: r.family, clientName: r.client_name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

/** Revoke every token in one of the member's token families (no-op for another member's family). */
export async function revokeFamily(memberId: string, family: string): Promise<void> {
  if (!UUID_RE.test(family) || !UUID_RE.test(memberId)) return;
  await sql()`
    update oauth_tokens set revoked_at = now()
    where member_id = ${memberId} and family = ${family} and revoked_at is null`;
}

const MAX_STATE = 1024;
const MAX_SCOPE = 200;

type AuthorizeParams = Record<string, string | string[] | undefined>;
export type AuthorizeRequest =
  | {
      ok: true;
      client: { id: string; name: string; redirect_uris: string[] };
      redirectUri: string;
      codeChallenge: string;
      state: string | null;
      scope: string | null;
      resource: string | null;
    }
  | { ok: false; error: string };

/**
 * Server-side check of an /oauth/authorize request, used by both the consent page and the POST that issues
 * the code. Every value must be a single string (no repeated keys). The client must exist, redirect_uri must
 * be exactly one of its registered URIs and still pass redirectAllowed, response_type must be `code`, the
 * method `S256` and the challenge 43 base64url chars. `state` (optional) and `scope` are length-capped, never
 * truncated. `resource`, if present, must be exactly mcpResource(); other unknown parameters are ignored.
 * When this fails the caller must show an error and must not redirect anywhere.
 */
export async function checkAuthorizeRequest(p: AuthorizeParams): Promise<AuthorizeRequest> {
  const one = (k: string): string | null | undefined => {
    const v = p[k];
    if (v === undefined) return null;
    return typeof v === "string" ? v : undefined; // undefined = repeated key or non-string: invalid
  };
  const clientId = one("client_id");
  const redirectUri = one("redirect_uri");
  const state = one("state");
  const scope = one("scope");
  if (!clientId || clientId.length > 100) return { ok: false, error: "Missing or invalid client_id." };
  if (!redirectUri || redirectUri.length > MAX_REDIRECT) return { ok: false, error: "Missing or invalid redirect_uri." };
  if (one("response_type") !== "code") return { ok: false, error: "response_type must be code." };
  if (one("code_challenge_method") !== "S256") return { ok: false, error: "code_challenge_method must be S256." };
  const challenge = one("code_challenge");
  if (!challenge || !CHALLENGE_RE.test(challenge)) return { ok: false, error: "Missing or invalid code_challenge." };
  if (state === undefined || (state !== null && state.length > MAX_STATE)) return { ok: false, error: "Invalid state." };
  if (scope === undefined || (scope !== null && scope.length > MAX_SCOPE)) return { ok: false, error: "Invalid scope." };
  const resource = one("resource");
  if (resource === undefined || (resource !== null && resource !== mcpResource())) {
    return { ok: false, error: "resource must be this site's MCP endpoint." };
  }
  const client = await getClient(clientId);
  if (!client) return { ok: false, error: "Unknown client." };
  if (!client.redirect_uris.includes(redirectUri) || !redirectAllowed(redirectUri)) {
    return { ok: false, error: "redirect_uri is not registered for this client." };
  }
  return { ok: true, client, redirectUri, codeChallenge: challenge, state: state || null, scope: scope || null, resource };
}
