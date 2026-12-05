import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Alert, AuthCard } from "@/components/AuthCard";
import { currentMember } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { checkAuthorizeRequest } from "@/lib/oauth";

export const metadata: Metadata = { title: "Connect Claude", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// next.config.ts sends `frame-ancestors 'none'` and no-store for this path (clickjacking).
const MAX_NAME = 60;
const HIDDEN = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

type Search = Record<string, string | string[] | undefined>;

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <AuthCard eyebrow="labb.com admin" title="Connect Claude">
      <Alert>This connection request can&apos;t be completed. {children}</Alert>
      <p className="fine">Start the connection again from Claude. If it keeps failing, ask the site developer.</p>
    </AuthCard>
  );
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  if (!dbConfigured) return <Problem>Sign-in isn&apos;t available.</Problem>;
  // Validate before anything else: a bad client, redirect or resource gets an error page, never a redirect.
  const check = await checkAuthorizeRequest(params);
  if (!check.ok) return <Problem>{check.error}</Problem>;

  const member = await currentMember();
  if (!member) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) qs.append(k, one);
    }
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${qs}`)}`);
  }
  // A signed-in non-admin would loop through /login (it sends signed-in visitors straight back), so stop here.
  if (member.role !== "admin") return <Problem>Only Labb admins can connect Claude to labb.com.</Problem>;

  const rawName = check.client.name;
  const name = rawName.length > MAX_NAME ? `${rawName.slice(0, MAX_NAME)}…` : rawName;
  const host = new URL(check.redirectUri).host;
  const values: Record<(typeof HIDDEN)[number], string | null> = {
    client_id: check.client.id,
    redirect_uri: check.redirectUri,
    response_type: "code",
    code_challenge: check.codeChallenge,
    code_challenge_method: "S256",
    state: check.state,
    scope: check.scope,
    resource: check.resource,
  };

  return (
    <AuthCard eyebrow="labb.com admin" title="Connect Claude">
      <p className="form-sub">{`Allow "${name}" (${host}) to use the labb.com admin as ${member.name}?`}</p>
      <p className="fine">
        It will be able to read and change leads, members, campaigns, courses, pricing and settings as you. Big changes
        still wait for your approval on labb.com. You can disconnect it any time under Settings.
      </p>
      <form action="/api/oauth/authorize" method="post" style={{ display: "flex", gap: 12, marginTop: 20 }}>
        {HIDDEN.map((k) => (values[k] === null ? null : <input key={k} type="hidden" name={k} value={values[k]!} />))}
        <button className="btn btn-primary" type="submit" name="decision" value="allow">Allow</button>
        <button className="btn btn-outline-dark" type="submit" name="decision" value="deny">Deny</button>
      </form>
    </AuthCard>
  );
}
