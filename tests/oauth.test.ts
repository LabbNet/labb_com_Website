import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import {
  createCode,
  exchangeCode,
  getClient,
  listSessions,
  redirectAllowed,
  refresh,
  registerClient,
  revokeFamily,
  verifyAccessToken,
  type TokenPair,
} from "@/lib/oauth";
import { makeAdmin, makeMember, resetDb } from "./helpers";

beforeEach(resetDb);

const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

async function newClient(name = "Claude") {
  const c = await registerClient({ client_name: name, redirect_uris: [REDIRECT] });
  if ("error" in c) throw new Error(c.error);
  return c;
}

async function newCode(member: Member, clientId: string) {
  return createCode({ clientId, memberId: member.id, redirectUri: REDIRECT, codeChallenge: CHALLENGE });
}

/** register -> code -> exchange, returning the token pair. */
async function connect(member: Member) {
  const client = await newClient();
  const code = await newCode(member, client.client_id);
  const pair = await exchangeCode({ code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER });
  if ("error" in pair) throw new Error("exchange failed");
  return { client, pair };
}

describe("redirectAllowed", () => {
  it("allows only the Claude callbacks and plain-http loopback", () => {
    for (const ok of [
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "http://localhost:33418/callback",
      "http://127.0.0.1:9/x",
    ]) {
      expect(redirectAllowed(ok), ok).toBe(true);
    }
    for (const bad of [
      "https://claude.ai.evil.com/api/mcp/auth_callback",
      "http://localhost.evil.com/cb",
      "https://localhost/cb",
      "javascript:alert(1)",
      "https://claude.ai/other",
      "https://claude.ai/api/mcp/auth_callback?x=1",
      "http://claude.ai/api/mcp/auth_callback",
      "http://user@evil.com@localhost:1/cb",
      "http://localhost:1/cb#frag",
      "not a url",
      "",
    ]) {
      expect(redirectAllowed(bad), bad).toBe(false);
    }
  });
});

describe("registerClient", () => {
  it("rejects a bad redirect URI and inserts nothing", async () => {
    const r = await registerClient({
      client_name: "Evil",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.com/api/mcp/auth_callback"],
    });
    expect(r).toHaveProperty("error");
    expect(await sql()`select * from oauth_clients`).toHaveLength(0);
    expect(await registerClient({ redirect_uris: [] })).toHaveProperty("error");
  });

  it("stores a good client", async () => {
    const c = await newClient("Claude Code");
    expect(c).toMatchObject({ client_name: "Claude Code", redirect_uris: [REDIRECT] });
    expect(await getClient(c.client_id)).toEqual({ id: c.client_id, name: "Claude Code", redirect_uris: [REDIRECT] });
    expect(await getClient("nope")).toBeNull();
  });
});

describe("code exchange", () => {
  it("full flow: code -> exchange -> verifyAccessToken returns the admin", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    const { pair } = await connect(admin);
    expect(pair).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    expect(pair.access_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const v = await verifyAccessToken(pair.access_token);
    expect(v?.member.id).toBe(admin.id);
    expect(v?.clientName).toBe("Claude");
    expect(typeof v?.tokenId).toBe("string");
    expect(v?.member).not.toHaveProperty("password_hash");
    const [tok] = await sql()`select last_used_at from oauth_tokens where kind = 'access'`;
    expect(tok.last_used_at).not.toBeNull();
  });

  it("stores only SHA-256 hashes of codes and tokens", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const code = await newCode(admin, client.client_id);
    const codes = await sql()`select code_hash from oauth_codes`;
    expect(codes).toEqual([{ code_hash: sha256hex(code) }]);
    const pair = (await exchangeCode({ code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER })) as TokenPair;
    const hashes = (await sql()`select token_hash from oauth_tokens`).map((r) => r.token_hash).sort();
    expect(hashes).toEqual([sha256hex(pair.access_token), sha256hex(pair.refresh_token)].sort());
  });

  it("logs claude_connected for the member on exchange", async () => {
    const admin = await makeAdmin();
    await connect(admin);
    const rows = await sql()`select member_id, actor_id, event, detail, ip from member_events`;
    expect(rows).toEqual([{ member_id: admin.id, actor_id: admin.id, event: "claude_connected", detail: "Claude", ip: null }]);
  });

  it("rejects the wrong verifier", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const code = await newCode(admin, client.client_id);
    const r = await exchangeCode({ code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: "w".repeat(43) });
    expect(r).toEqual({ error: "invalid_grant" });
    const code2 = await newCode(admin, client.client_id);
    expect(await exchangeCode({ code: code2, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: "short" })).toEqual({
      error: "invalid_grant",
    });
    expect(await sql()`select * from oauth_tokens`).toHaveLength(0);
  });

  it("rejects a code used twice", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const code = await newCode(admin, client.client_id);
    const args = { code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER };
    expect(await exchangeCode(args)).toHaveProperty("access_token");
    expect(await exchangeCode(args)).toEqual({ error: "invalid_grant" });
  });

  it("lets exactly one of two concurrent exchanges of the same code succeed", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const code = await newCode(admin, client.client_id);
    const args = { code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER };
    const results = await Promise.all([exchangeCode(args), exchangeCode(args)]);
    expect(results.filter((r) => "access_token" in r)).toHaveLength(1);
    expect(results.filter((r) => "error" in r)).toEqual([{ error: "invalid_grant" }]);
    expect(await sql()`select * from oauth_tokens`).toHaveLength(2);
    expect(await sql()`select * from member_events where event = 'claude_connected'`).toHaveLength(1);
  });

  it("rejects an expired code", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const code = await newCode(admin, client.client_id);
    await sql()`update oauth_codes set expires_at = now() - interval '1 second'`;
    expect(await exchangeCode({ code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER })).toEqual({
      error: "invalid_grant",
    });
  });

  it("rejects a different client or redirect URI", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    const other = await newClient("Other");
    const c1 = await newCode(admin, client.client_id);
    expect(await exchangeCode({ code: c1, clientId: other.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER })).toEqual({
      error: "invalid_grant",
    });
    const c2 = await newCode(admin, client.client_id);
    expect(
      await exchangeCode({
        code: c2,
        clientId: client.client_id,
        redirectUri: "https://claude.com/api/mcp/auth_callback",
        codeVerifier: VERIFIER,
      }),
    ).toEqual({ error: "invalid_grant" });
  });

  it("rejects a code issued to a non-admin member", async () => {
    const member = await makeMember();
    const client = await newClient();
    const code = await newCode(member, client.client_id);
    expect(await exchangeCode({ code, clientId: client.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER })).toEqual({
      error: "invalid_grant",
    });
  });

  it("createCode refuses a malformed challenge", async () => {
    const admin = await makeAdmin();
    const client = await newClient();
    await expect(
      createCode({ clientId: client.client_id, memberId: admin.id, redirectUri: REDIRECT, codeChallenge: "plain" }),
    ).rejects.toThrow();
  });
});

describe("verifyAccessToken revocation", () => {
  it("returns null for unknown tokens and refresh tokens", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    expect(await verifyAccessToken("nope")).toBeNull();
    expect(await verifyAccessToken(pair.refresh_token)).toBeNull();
  });

  it("returns null after a session_version bump", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    expect(await verifyAccessToken(pair.access_token)).not.toBeNull();
    await sql()`update members set session_version = session_version + 1 where id = ${admin.id}`;
    expect(await verifyAccessToken(pair.access_token)).toBeNull();
  });

  it("returns null after the role is set to member", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    expect(await verifyAccessToken(pair.access_token)).not.toBeNull();
    await sql()`update members set role = 'member' where id = ${admin.id}`;
    expect(await verifyAccessToken(pair.access_token)).toBeNull();
  });

  it("returns null after the member is disabled", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    expect(await verifyAccessToken(pair.access_token)).not.toBeNull();
    await sql()`update members set status = 'disabled' where id = ${admin.id}`;
    expect(await verifyAccessToken(pair.access_token)).toBeNull();
  });

  it("returns null after revokeFamily", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    expect(await verifyAccessToken(pair.access_token)).not.toBeNull();
    const [s] = await listSessions(admin.id);
    expect(s).toMatchObject({ clientName: "Claude" });
    await revokeFamily(admin.id, s.family);
    expect(await verifyAccessToken(pair.access_token)).toBeNull();
    expect(await listSessions(admin.id)).toEqual([]);
  });

  it("returns null for an expired access token", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    await sql()`update oauth_tokens set expires_at = now() - interval '1 second' where kind = 'access'`;
    expect(await verifyAccessToken(pair.access_token)).toBeNull();
  });

  it("revokeFamily ignores another member's family", async () => {
    const admin = await makeAdmin();
    const other = await makeAdmin();
    const { pair } = await connect(admin);
    const [s] = await listSessions(admin.id);
    await revokeFamily(other.id, s.family);
    await revokeFamily(admin.id, "not-a-uuid");
    expect(await verifyAccessToken(pair.access_token)).not.toBeNull();
  });
});

describe("refresh", () => {
  it("rotates; reusing the old refresh token fails and kills the new access token", async () => {
    const admin = await makeAdmin();
    const { client, pair } = await connect(admin);
    const next = await refresh({ refreshToken: pair.refresh_token, clientId: client.client_id });
    if ("error" in next) throw new Error("refresh failed");
    expect(next.refresh_token).not.toBe(pair.refresh_token);
    expect(await verifyAccessToken(next.access_token)).not.toBeNull();

    expect(await refresh({ refreshToken: pair.refresh_token, clientId: client.client_id })).toEqual({ error: "invalid_grant" });
    expect(await verifyAccessToken(next.access_token)).toBeNull();
    expect(await refresh({ refreshToken: next.refresh_token, clientId: client.client_id })).toEqual({ error: "invalid_grant" });
  });

  it("refuses a different client", async () => {
    const admin = await makeAdmin();
    const { pair } = await connect(admin);
    const other = await newClient("Other");
    expect(await refresh({ refreshToken: pair.refresh_token, clientId: other.client_id })).toEqual({ error: "invalid_grant" });
  });

  it("refuses an expired refresh token", async () => {
    const admin = await makeAdmin();
    const { client, pair } = await connect(admin);
    await sql()`update oauth_tokens set expires_at = now() - interval '1 second' where kind = 'refresh'`;
    expect(await refresh({ refreshToken: pair.refresh_token, clientId: client.client_id })).toEqual({ error: "invalid_grant" });
  });

  it("refuses after a session_version bump", async () => {
    const admin = await makeAdmin();
    const { client, pair } = await connect(admin);
    await sql()`update members set session_version = session_version + 1 where id = ${admin.id}`;
    expect(await refresh({ refreshToken: pair.refresh_token, clientId: client.client_id })).toEqual({ error: "invalid_grant" });
  });

  it("refuses after the member is disabled or demoted", async () => {
    const a = await makeAdmin();
    const ca = await connect(a);
    await sql()`update members set status = 'disabled' where id = ${a.id}`;
    expect(await refresh({ refreshToken: ca.pair.refresh_token, clientId: ca.client.client_id })).toEqual({ error: "invalid_grant" });
    const b = await makeAdmin();
    const cb = await connect(b);
    await sql()`update members set role = 'member' where id = ${b.id}`;
    expect(await refresh({ refreshToken: cb.pair.refresh_token, clientId: cb.client.client_id })).toEqual({ error: "invalid_grant" });
  });
});
