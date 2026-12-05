import { site } from "@/lib/site";

// RFC 8414 metadata for the site's OAuth server (Claude connectors). Public and static.
export function GET() {
  return Response.json(
    {
      issuer: site.url,
      authorization_endpoint: `${site.url}/oauth/authorize`,
      token_endpoint: `${site.url}/api/oauth/token`,
      registration_endpoint: `${site.url}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" } },
  );
}
