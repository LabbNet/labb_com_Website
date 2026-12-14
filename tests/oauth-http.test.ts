import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

// Route handlers and the page read cookies()/headers() from next/headers. Back them with per-test state.
const scope = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => scope.headers,
  cookies: async () => ({
    get: (n: string) => (scope.cookies.has(n) ? { name: n, value: scope.cookies.get(n)! } : undefined),
    has: (n: string) => scope.cookies.has(n),
    set: (n: string, v: string) => void scope.cookies.set(n, v),
    delete: (n: string) => void scope.cookies.delete(n),
  }),
}));

import { sql } from "@/lib/db";
import { hashPassword, type Member } from "@/lib/auth";
import { COOKIE, sign } from "@/lib/session";
import { checkAuthorizeRequest, createCode, exchangeCode, listSessions, registerClient } from "@/lib/oauth";
import { GET as protectedResource } from "@/app/.well-known/oauth-protected-resource/route";
import { GET as protectedResourceMcp } from "@/app/.well-known/oauth-protected-resource/api/mcp/route";
import { GET as authServer } from "@/app/.well-known/oauth-authorization-server/route";
import { POST as register } from "@/app/api/oauth/register/route";
import { POST as token } from "@/app/api/oauth/token/route";
import { POST as authorize } from "@/app/api/oauth/authorize/route";
import { POST as claudeAdmin } from "@/app/api/admin/claude/route";
import { POST as login } from "@/app/api/auth/login/route";
import AuthorizePage from "@/app/oauth/authorize/page";
import nextConfig from "@/next.config";
import { makeAdmin, makeMember, resetDb } from "./helpers";

const SITE = "https://labb.test";
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const LOOPBACK = "http://localhost:33418/callback?x=1";
const RESOURCE = `${SITE}/api/mcp`;

let ipSeq = 0;
const freshIp = () => `10.0.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

beforeEach(async () => {
  await resetDb();
  scope.headers = new Headers({ host: "labb.test", origin: SITE, "cf-connecting-ip": freshIp() });
  scope.cookies = new Map();
});

async function signIn(m: Member) {
  scope.cookies.set(COOKIE, await sign({ mid: m.id, sv: m.session_version, role: m.role, member: true, lead: true, email: m.email }));
}

async function newClient(uris = [REDIRECT, LOOPBACK], name = "Claude") {
  const c = await registerClient({ client_name: name, redirect_uris: uris });
  if ("error" in c) throw new Error(c.error);
  return c;
}

const form = (url: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: "POST",
    headers: { host: "labb.test", "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });

const json = (url: string, body: string, ip = freshIp()) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body });

function authParams(clientId: string, over: Record<string, string | undefined> = {}): Record<string, string> {
  const p: Record<string, string | undefined> = {
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "st-123",
    ...over,
  };
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, string>;
}

describe("metadata", () => {
  it("protected resource metadata", async () => {
    const res = await protectedResource();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      resource: `${SITE}/api/mcp`,
      authorization_servers: [SITE],
      bearer_methods_supported: ["header"],
    });
  });

  it("serves the same protected resource metadata at the RFC 9728 path-suffixed alias", async () => {
    const [a, b] = [await protectedResource(), await protectedResourceMcp()];
    expect(b.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    expect(b.headers.get("access-control-allow-origin")).toBe("*");
    expect(b.headers.get("cache-control")).toBe(a.headers.get("cache-control"));
  });

  it("authorization server metadata", async () => {
    const res = await authServer();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      issuer: SITE,
      authorization_endpoint: `${SITE}/oauth/authorize`,
      token_endpoint: `${SITE}/api/oauth/token`,
      registration_endpoint: `${SITE}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  });
});

describe("POST /api/oauth/register", () => {
  it("registers a Claude callback client", async () => {
    const res = await register(json(`${SITE}/api/oauth/register`, JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] })));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.client_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.redirect_uris).toEqual([REDIRECT]);
    expect(body.token_endpoint_auth_method).toBe("none");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [row] = await sql()<{ name: string }[]>`select name from oauth_clients where id = ${body.client_id}`;
    expect(row.name).toBe("Claude");
  });

  it("rejects an evil redirect URI", async () => {
    const res = await register(json(`${SITE}/api/oauth/register`, JSON.stringify({ client_name: "x", redirect_uris: ["https://claude.ai.evil.com/cb"] })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_redirect_uri");
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from oauth_clients`;
    expect(n).toBe(0);
  });

  it("rejects a redirect URI longer than 512 characters, at the route and in registerClient", async () => {
    const base = "http://localhost:33418/";
    const at512 = base + "a".repeat(512 - base.length);
    const over = at512 + "a";
    expect("error" in (await registerClient({ client_name: "x", redirect_uris: [over] }))).toBe(true);
    expect("error" in (await registerClient({ client_name: "x", redirect_uris: [REDIRECT, over] }))).toBe(true);
    const res = await register(json(`${SITE}/api/oauth/register`, JSON.stringify({ client_name: "x", redirect_uris: [over] })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_redirect_uri");
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from oauth_clients`;
    expect(n).toBe(0);
    const ok = await registerClient({ client_name: "x", redirect_uris: [at512] });
    expect("client_id" in ok).toBe(true);
  });

  it("rejects a body that is not JSON", async () => {
    const res = await register(json(`${SITE}/api/oauth/register`, "not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_client_metadata");
  });

  it("limits each IP to 20 registrations a minute", async () => {
    const ip = freshIp();
    const body = JSON.stringify({ client_name: "c", redirect_uris: [REDIRECT] });
    for (let i = 0; i < 20; i++) expect((await register(json(`${SITE}/api/oauth/register`, body, ip))).status).toBe(201);
    expect((await register(json(`${SITE}/api/oauth/register`, body, ip))).status).toBe(429);
    expect((await register(json(`${SITE}/api/oauth/register`, body, freshIp()))).status).toBe(201);
  });
});

describe("POST /api/oauth/token", () => {
  const tokenReq = (fields: Record<string, string>, ip = freshIp()) =>
    form(`${SITE}/api/oauth/token`, fields, { "cf-connecting-ip": ip });

  const noStore = (res: Response) => {
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
  };

  it("rejects a bad code with invalid_grant", async () => {
    const c = await newClient();
    const res = await token(tokenReq({ grant_type: "authorization_code", code: "nope", client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_grant");
    noStore(res);
  });

  it("rejects an unknown grant type", async () => {
    const res = await token(tokenReq({ grant_type: "password", username: "a", password: "b" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("unsupported_grant_type");
    noStore(res);
  });

  it("rejects missing parameters with invalid_request", async () => {
    const res = await token(tokenReq({ grant_type: "authorization_code", code: "x" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_request");
    noStore(res);
  });

  it("exchanges a valid code for Bearer tokens, then refreshes", async () => {
    const admin = await makeAdmin();
    const c = await newClient();
    const code = await createCode({ clientId: c.client_id, memberId: admin.id, redirectUri: REDIRECT, codeChallenge: CHALLENGE });
    const res = await token(tokenReq({ grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER }));
    expect(res.status).toBe(200);
    noStore(res);
    const body = await res.json();
    expect(body.token_type).toBe("Bearer");
    expect(body.expires_in).toBe(3600);
    expect(typeof body.access_token).toBe("string");

    const r2 = await token(tokenReq({ grant_type: "refresh_token", refresh_token: body.refresh_token, client_id: c.client_id }));
    expect(r2.status).toBe(200);
    noStore(r2);
    expect((await r2.json()).token_type).toBe("Bearer");
  });

  it("accepts only an application/x-www-form-urlencoded body", async () => {
    const fields = { grant_type: "refresh_token", refresh_token: "r", client_id: "c" };
    const bodies: [string | null, BodyInit][] = [
      ["application/json", JSON.stringify(fields)],
      ["text/plain", new URLSearchParams(fields).toString()],
      [null, new URLSearchParams(fields).toString()],
    ];
    for (const [type, body] of bodies) {
      const headers: Record<string, string> = { "cf-connecting-ip": freshIp() };
      if (type) headers["content-type"] = type;
      const res = await token(new Request(`${SITE}/api/oauth/token`, { method: "POST", headers, body }));
      expect(res.status, String(type)).toBe(400);
      expect((await res.json()).error, String(type)).toBe("invalid_request");
      noStore(res);
    }
    const mp = new FormData();
    for (const [k, v] of Object.entries(fields)) mp.set(k, v);
    const res = await token(new Request(`${SITE}/api/oauth/token`, { method: "POST", headers: { "cf-connecting-ip": freshIp() }, body: mp }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_request");
  });

  it("accepts a charset parameter on the form content type", async () => {
    const res = await token(form(`${SITE}/api/oauth/token`, { grant_type: "refresh_token", refresh_token: "nope", client_id: "c" }, {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "cf-connecting-ip": freshIp(),
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_grant");
  });

  it("rejects any repeated parameter with invalid_request", async () => {
    const admin = await makeAdmin();
    const c = await newClient();
    const code = await createCode({ clientId: c.client_id, memberId: admin.id, redirectUri: REDIRECT, codeChallenge: CHALLENGE });
    const base = { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    for (const k of [...Object.keys(base), "resource", "scope"]) {
      const q = new URLSearchParams(base);
      const v = k === "resource" ? RESOURCE : k === "scope" ? "x" : q.get(k)!;
      if (!q.has(k)) q.append(k, v);
      q.append(k, v); // the same value twice: still rejected
      const res = await token(new Request(`${SITE}/api/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": freshIp() },
        body: q.toString(),
      }));
      expect(res.status, k).toBe(400);
      expect((await res.json()).error, k).toBe("invalid_request");
    }
    // The code was never consumed by any of those, so it still works.
    const ok = await token(tokenReq(base));
    expect(ok.status).toBe(200);
  });

  it("rejects a missing grant_type with invalid_request", async () => {
    const res = await token(tokenReq({ refresh_token: "r", client_id: "c" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_request");
    noStore(res);
  });

  it("checks the resource parameter when present", async () => {
    const admin = await makeAdmin();
    const c = await newClient();
    const code = await createCode({ clientId: c.client_id, memberId: admin.id, redirectUri: REDIRECT, codeChallenge: CHALLENGE });
    const base = { grant_type: "authorization_code", code, client_id: c.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    for (const resource of ["https://evil.example/api/mcp", `${SITE}/api/mcp/`, `${SITE}/`, SITE, ""]) {
      const res = await token(tokenReq({ ...base, resource }));
      expect(res.status, resource).toBe(400);
      expect((await res.json()).error, resource).toBe("invalid_target");
      noStore(res);
    }
    const res = await token(tokenReq({ ...base, resource: RESOURCE }));
    expect(res.status).toBe(200);
    const body = await res.json();
    const bad = await token(tokenReq({ grant_type: "refresh_token", refresh_token: body.refresh_token, client_id: c.client_id, resource: "https://evil.example/" }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("invalid_target");
    const r2 = await token(tokenReq({ grant_type: "refresh_token", refresh_token: body.refresh_token, client_id: c.client_id, resource: RESOURCE }));
    expect(r2.status).toBe(200);
  });

  it("limits each IP to 20 token calls a minute", async () => {
    const ip = freshIp();
    for (let i = 0; i < 20; i++) expect((await token(tokenReq({ grant_type: "x" }, ip))).status).toBe(400);
    const res = await token(tokenReq({ grant_type: "x" }, ip));
    expect(res.status).toBe(429);
    noStore(res);
  });
});

describe("checkAuthorizeRequest", () => {
  it("accepts a valid request and returns the client", async () => {
    const c = await newClient();
    const r = await checkAuthorizeRequest({ ...authParams(c.client_id), scope: "mcp", resource: `${SITE}/api/mcp` });
    expect(r).toMatchObject({ ok: true, redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: "st-123", scope: "mcp" });
    if (r.ok) expect(r.client.id).toBe(c.client_id);
  });

  it("requires resource, when present, to be exactly the MCP endpoint", async () => {
    const c = await newClient();
    expect(await checkAuthorizeRequest(authParams(c.client_id))).toMatchObject({ ok: true, resource: null });
    expect(await checkAuthorizeRequest({ ...authParams(c.client_id), resource: RESOURCE })).toMatchObject({ ok: true, resource: RESOURCE });
    for (const resource of ["https://evil.example/api/mcp", `${RESOURCE}/`, SITE, `${SITE}/`, "", [RESOURCE, RESOURCE]]) {
      expect((await checkAuthorizeRequest({ ...authParams(c.client_id), resource })).ok, JSON.stringify(resource)).toBe(false);
    }
  });

  it("allows a missing state", async () => {
    const c = await newClient();
    const r = await checkAuthorizeRequest(authParams(c.client_id, { state: undefined }));
    expect(r).toMatchObject({ ok: true, state: null });
  });

  it("rejects every bad parameter", async () => {
    const c = await newClient();
    const bad: Record<string, string | string[] | undefined>[] = [
      authParams("00000000-0000-0000-0000-000000000000"),
      authParams(c.client_id, { client_id: undefined }),
      authParams(c.client_id, { redirect_uri: "http://localhost:9999/other" }),
      authParams(c.client_id, { redirect_uri: undefined }),
      authParams(c.client_id, { response_type: "token" }),
      authParams(c.client_id, { response_type: undefined }),
      authParams(c.client_id, { code_challenge_method: "plain" }),
      authParams(c.client_id, { code_challenge_method: undefined }),
      authParams(c.client_id, { code_challenge: "short" }),
      authParams(c.client_id, { code_challenge: undefined }),
      authParams(c.client_id, { state: "s".repeat(1025) }),
      { ...authParams(c.client_id), redirect_uri: [REDIRECT, REDIRECT] },
      { ...authParams(c.client_id), state: ["a", "b"] },
    ];
    for (const p of bad) expect((await checkAuthorizeRequest(p)).ok, JSON.stringify(p)).toBe(false);
  });

  it("rejects a registered redirect that is no longer allowed", async () => {
    await sql()`insert into oauth_clients (id, name, redirect_uris) values ('evil-client', 'Evil', ${["https://evil.example/cb"]})`;
    const r = await checkAuthorizeRequest(authParams("evil-client", { redirect_uri: "https://evil.example/cb" }));
    expect(r.ok).toBe(false);
  });
});

describe("POST /api/oauth/authorize", () => {
  const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: SITE }) =>
    authorize(form(`${SITE}/api/oauth/authorize`, fields, headers));

  it("Allow redirects to the registered URI with a working code and the state", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), decision: "allow" });
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT);
    expect(loc.searchParams.get("state")).toBe("st-123");
    const code = loc.searchParams.get("code")!;
    const pair = await exchangeCode({ code, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER });
    expect("access_token" in pair).toBe(true);
  });

  it("keeps an existing query on a loopback redirect and omits a missing state", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id, { redirect_uri: LOOPBACK, state: undefined }), decision: "allow" });
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("http://localhost:33418/callback");
    expect(loc.searchParams.get("x")).toBe("1");
    expect(loc.searchParams.get("code")).toBeTruthy();
    expect(loc.searchParams.has("state")).toBe(false);
  });

  it("Deny redirects with access_denied and no code", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), decision: "deny" });
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("state")).toBe("st-123");
    expect(loc.searchParams.has("code")).toBe(false);
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from oauth_codes`;
    expect(n).toBe(0);
  });

  it("never redirects to an unknown client or unregistered redirect", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    for (const p of [
      authParams("00000000-0000-0000-0000-000000000000"),
      authParams(c.client_id, { redirect_uri: "http://localhost:1/evil" }),
      authParams(c.client_id, { response_type: "token" }),
      authParams(c.client_id, { code_challenge_method: "plain" }),
      authParams(c.client_id, { code_challenge: "bad" }),
    ]) {
      for (const decision of ["allow", "deny"]) {
        const res = await post({ ...p, decision });
        expect(res.status, `${decision} ${JSON.stringify(p)}`).toBe(400);
        expect(res.headers.get("location")).toBeNull();
      }
    }
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from oauth_codes`;
    expect(n).toBe(0);
  });

  it("never redirects a signed-out visitor for an invalid request, not even to login", async () => {
    const c = await newClient();
    for (const p of [
      authParams("00000000-0000-0000-0000-000000000000"),
      authParams(c.client_id, { redirect_uri: "http://localhost:1/evil" }),
      authParams(c.client_id, { code_challenge: "bad" }),
      { ...authParams(c.client_id), resource: "https://evil.example/api/mcp" },
    ]) {
      for (const decision of ["allow", "deny"]) {
        const res = await post({ ...p, decision });
        expect(res.status, `${decision} ${JSON.stringify(p)}`).toBe(400);
        expect(res.headers.get("location")).toBeNull();
      }
    }
  });

  it("refuses a wrong resource for a signed-in admin and accepts the MCP endpoint", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    for (const resource of ["https://evil.example/api/mcp", `${RESOURCE}/`, ""]) {
      for (const decision of ["allow", "deny"]) {
        const res = await post({ ...authParams(c.client_id), resource, decision });
        expect(res.status, `${decision} ${resource}`).toBe(400);
        expect(res.headers.get("location")).toBeNull();
      }
    }
    const res = await post({ ...authParams(c.client_id), resource: RESOURCE, decision: "allow" });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).searchParams.get("code")).toBeTruthy();
  });

  it("refuses a cross-site post", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.example" });
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), decision: "allow" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from oauth_codes`;
    expect(n).toBe(0);
  });

  it("sends a signed-out visitor to login and back to the consent page", async () => {
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), decision: "allow" });
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    const next = new URL(loc.searchParams.get("next")!, SITE);
    expect(next.pathname).toBe("/oauth/authorize");
    expect(next.searchParams.get("client_id")).toBe(c.client_id);
    expect(next.searchParams.get("code_challenge")).toBe(CHALLENGE);
  });

  it("keeps resource in the login next for a signed-out visitor", async () => {
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), resource: RESOURCE, decision: "allow" });
    expect(res.status).toBe(303);
    const next = new URL(new URL(res.headers.get("location")!).searchParams.get("next")!, SITE);
    expect(next.searchParams.get("resource")).toBe(RESOURCE);
  });

  it("refuses a signed-in non-admin", async () => {
    const m = await makeMember();
    await signIn(m);
    const c = await newClient();
    const res = await post({ ...authParams(c.client_id), decision: "allow" });
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
  });

  it("refuses a signed-in reader or rep (main's requireAdmin is role admin) and issues no code", async () => {
    for (const role of ["reader", "rep"]) {
      const m = await makeMember({ role });
      await signIn(m);
      const c = await newClient();
      const res = await post({ ...authParams(c.client_id), decision: "allow" });
      expect(res.status, role).toBe(403);
      expect(res.headers.get("location")).toBeNull();
      expect(await sql()`select 1 from oauth_codes where member_id = ${m.id}`).toHaveLength(0);
    }
  });
});

describe("/oauth/authorize page", () => {
  const render = async (params: Record<string, string | string[]>) =>
    renderToStaticMarkup((await AuthorizePage({ searchParams: Promise.resolve(params) })) as ReactElement);

  it("shows the consent text with Allow and Deny", async () => {
    const admin = await makeAdmin({ name: "Ann Admin" });
    await signIn(admin);
    const c = await newClient();
    const html = await render(authParams(c.client_id));
    expect(html).toContain("Allow &quot;Claude&quot; (claude.ai) to use the labb.com admin as Ann Admin?");
    expect(html).toContain('action="/api/oauth/authorize"');
    expect(html).toContain('value="allow"');
    expect(html).toContain('value="deny"');
    expect(html).toContain(`value="${CHALLENGE}"`);
  });

  it("escapes and shortens the client name", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient([REDIRECT], `<img src=x onerror=alert(1)>${"A".repeat(90)}`);
    const html = await render(authParams(c.client_id));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("A".repeat(61));
  });

  it("shows an error page, not a redirect, for an invalid request", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    const html = await render(authParams(c.client_id, { redirect_uri: "http://localhost:1/evil" }));
    expect(html).toContain("can&#x27;t be completed");
    expect(html).not.toContain("/api/oauth/authorize");
  });

  it("carries resource through the consent form", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const c = await newClient();
    const html = await render({ ...authParams(c.client_id), resource: RESOURCE });
    expect(html).toContain(`name="resource" value="${RESOURCE}"`);
    expect(await render(authParams(c.client_id))).not.toContain('name="resource"');
  });

  it("shows an error page for a wrong resource, signed in or out", async () => {
    const c = await newClient();
    const params = { ...authParams(c.client_id), resource: "https://evil.example/api/mcp" };
    expect(await render(params)).toContain("can&#x27;t be completed");
    await signIn(await makeAdmin());
    const html = await render(params);
    expect(html).toContain("can&#x27;t be completed");
    expect(html).not.toContain("/api/oauth/authorize");
  });

  it("validates before asking a signed-out visitor to sign in", async () => {
    const html = await render(authParams("00000000-0000-0000-0000-000000000000"));
    expect(html).toContain("can&#x27;t be completed");
  });

  it("redirects a signed-out visitor to login with the full authorize URL as next", async () => {
    const c = await newClient();
    const params = { ...authParams(c.client_id), resource: `${SITE}/api/mcp` };
    let digest = "";
    try {
      await render(params);
    } catch (e) {
      digest = String((e as { digest?: string }).digest);
    }
    expect(digest).toContain("NEXT_REDIRECT");
    const target = digest.split(";")[2];
    const loc = new URL(target, SITE);
    expect(loc.pathname).toBe("/login");
    const next = new URL(loc.searchParams.get("next")!, SITE);
    expect(next.pathname).toBe("/oauth/authorize");
    expect(Object.fromEntries(next.searchParams)).toEqual(params);
  });

  it("shows the admins-only error to a signed-in reader or rep, with no consent form", async () => {
    for (const role of ["reader", "rep"]) {
      const m = await makeMember({ role });
      await signIn(m);
      const c = await newClient();
      const html = await render(authParams(c.client_id));
      expect(html, role).toContain("Only Labb admins");
      expect(html).not.toContain("/api/oauth/authorize");
    }
  });

  it("shows an error, not a login loop, to a signed-in non-admin", async () => {
    const m = await makeMember();
    await signIn(m);
    const c = await newClient();
    const html = await render(authParams(c.client_id));
    expect(html).toContain("Only Labb admins");
    expect(html).not.toContain("/api/oauth/authorize");
  });
});

describe("consent page framing", () => {
  it("sends frame-ancestors 'none' and no-store on /oauth/authorize", async () => {
    const rules = await nextConfig.headers!();
    const rule = rules.find((r) => r.source === "/oauth/authorize");
    expect(rule).toBeTruthy();
    const h = Object.fromEntries(rule!.headers.map((x) => [x.key.toLowerCase(), x.value]));
    expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["cache-control"]).toBe("no-store");
  });
});

describe("POST /api/admin/claude (revoke)", () => {
  async function connected(admin: Member) {
    const c = await newClient([REDIRECT], "Claude Desktop");
    const code = await createCode({ clientId: c.client_id, memberId: admin.id, redirectUri: REDIRECT, codeChallenge: CHALLENGE });
    const pair = await exchangeCode({ code, clientId: c.client_id, redirectUri: REDIRECT, codeVerifier: VERIFIER });
    if (!("access_token" in pair)) throw new Error("exchange failed");
    const [s] = await listSessions(admin.id);
    return s;
  }

  it("revokes the admin's session and logs it", async () => {
    const admin = await makeAdmin();
    await signIn(admin);
    const s = await connected(admin);
    const res = await claudeAdmin(form(`${SITE}/api/admin/claude`, { family: s.family }, { origin: SITE }));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/admin/settings");
    expect(await listSessions(admin.id)).toEqual([]);
    const ev = await sql()<{ actor_id: string; detail: string }[]>`
      select actor_id, detail from member_events where member_id = ${admin.id} and event = 'claude_disconnected'`;
    expect(ev).toEqual([{ actor_id: admin.id, detail: "Claude Desktop" }]);
    const ae = await sql()<{ entity: string; entity_id: string; action: string; channel: string }[]>`
      select entity, entity_id, action, channel from admin_events`;
    expect(ae).toEqual([{ entity: "claude_session", entity_id: s.family, action: "disconnect", channel: "web" }]);
    expect(scope.cookies.get("labb_flash")).toContain("ok");
  });

  it("does not touch or log another admin's session", async () => {
    const owner = await makeAdmin();
    const s = await connected(owner);
    const other = await makeAdmin();
    await signIn(other);
    await claudeAdmin(form(`${SITE}/api/admin/claude`, { family: s.family }, { origin: SITE }));
    expect(await listSessions(owner.id)).toHaveLength(1);
    const [{ n }] = await sql()<{ n: number }[]>`select count(*)::int as n from member_events where event = 'claude_disconnected'`;
    expect(n).toBe(0);
    expect(scope.cookies.get("labb_flash")).toContain("error");
  });

  it("refuses a cross-site post and non-admins", async () => {
    const admin = await makeAdmin();
    const s = await connected(admin);
    await signIn(admin);
    scope.headers = new Headers({ host: "labb.test", origin: "https://evil.example" });
    await claudeAdmin(form(`${SITE}/api/admin/claude`, { family: s.family }, { origin: "https://evil.example" }));
    expect(await listSessions(admin.id)).toHaveLength(1);

    scope.headers = new Headers({ host: "labb.test", origin: SITE });
    const m = await makeMember();
    await signIn(m);
    const res = await claudeAdmin(form(`${SITE}/api/admin/claude`, { family: s.family }, { origin: SITE }));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(await listSessions(admin.id)).toHaveLength(1);
  });
});

describe("login keeps a long authorize URL in next", () => {
  it("redirects back to the full /oauth/authorize URL after sign-in", async () => {
    const admin = await makeAdmin();
    const pw = "correct-horse-battery-9";
    await sql()`update members set password_hash = ${await hashPassword(pw)} where id = ${admin.id}`;
    const next = `/oauth/authorize?${new URLSearchParams({
      ...authParams("11111111-2222-3333-4444-555555555555", { redirect_uri: `http://localhost:33418/callback?${"q".repeat(300)}`, state: "s".repeat(400) }),
      resource: `${SITE}/api/mcp`,
    })}`;
    expect(next.length).toBeGreaterThan(900);
    const res = await login(form(`${SITE}/api/auth/login`, { username: admin.username, password: pw, next }, { origin: SITE }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${SITE}${next}`);
  });
});
