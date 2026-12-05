import { protectedResourceMetadata } from "@/lib/oauth-metadata";

// RFC 9728 metadata for the MCP endpoint. Public and static; any origin may read it. The same document is
// served at the path-suffixed alias /.well-known/oauth-protected-resource/api/mcp.
export function GET() {
  return Response.json(protectedResourceMetadata(), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
