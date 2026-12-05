import { site } from "@/lib/site";

// RFC 9728 metadata for the MCP endpoint. Public and static; any origin may read it.
export function GET() {
  return Response.json(
    { resource: `${site.url}/api/mcp`, authorization_servers: [site.url], bearer_methods_supported: ["header"] },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" } },
  );
}
