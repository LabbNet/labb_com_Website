import { currentMember, sameOrigin } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { go } from "@/lib/http";
import { checkAuthorizeRequest, createCode } from "@/lib/oauth";

// Consent form target (Allow / Deny on /oauth/authorize). Re-validates every parameter here; on any problem
// it answers with an error page and never redirects. The only redirect off-site is to a redirect_uri that
// was just checked against the client's registration (so not via go(), which is same-site only).
const PARAMS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"];

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function errorPage(status: number, message: string) {
  const body = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Connection not completed</title>
<p>This connection request can't be completed: ${escapeHtml(message)}</p><p><a href="/">labb.com</a></p>`;
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "frame-ancestors 'none'",
    },
  });
}

export async function POST(req: Request) {
  if (!dbConfigured) return errorPage(503, "sign-in isn't available.");
  if (!(await sameOrigin())) return errorPage(403, "the request didn't come from labb.com.");
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return errorPage(400, "the form was empty.");
  }
  const params: Record<string, string | string[] | undefined> = {};
  for (const k of PARAMS) {
    const all = fd.getAll(k).filter((v): v is string => typeof v === "string");
    if (all.length) params[k] = all.length === 1 ? all[0] : all;
  }

  // Validate before anything else: an invalid client, redirect or resource never gets any redirect, not
  // even to /login for a signed-out visitor.
  const check = await checkAuthorizeRequest(params);
  if (!check.ok) return errorPage(400, check.error);

  const admin = await currentMember();
  if (!admin) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (typeof v === "string") qs.set(k, v);
    return go(req, `/login?next=${encodeURIComponent(`/oauth/authorize?${qs}`)}`);
  }
  if (admin.role !== "admin") return errorPage(403, "only Labb admins can connect Claude.");

  const target = new URL(check.redirectUri);
  if (fd.get("decision") === "allow") {
    let code: string;
    try {
      code = await createCode({
        clientId: check.client.id,
        memberId: admin.id,
        redirectUri: check.redirectUri,
        codeChallenge: check.codeChallenge,
        scope: check.scope ?? undefined,
      });
    } catch {
      return errorPage(400, "the client registration is no longer valid.");
    }
    target.searchParams.set("code", code);
  } else {
    target.searchParams.set("error", "access_denied");
  }
  if (check.state) target.searchParams.set("state", check.state);
  return new Response(null, { status: 303, headers: { Location: target.href, "Cache-Control": "no-store" } });
}
