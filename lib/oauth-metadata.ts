import { site } from "@/lib/site";

// Public OAuth facts shared by the metadata routes, the consent flow and the token endpoint. No database.

/** The one resource (RFC 8707) these tokens are for: the MCP endpoint, exactly, no trailing slash. */
export const mcpResource = () => `${site.url}/api/mcp`;

/** RFC 9728 protected resource metadata, served at the root path and at the /api/mcp-suffixed alias. */
export function protectedResourceMetadata() {
  return { resource: mcpResource(), authorization_servers: [site.url], bearer_methods_supported: ["header"] };
}
