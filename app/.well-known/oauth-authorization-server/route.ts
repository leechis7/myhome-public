import { authorizationServerMetadata } from "@/lib/oauth/protocol";
import { site } from "@/lib/site";
import { mcpOn } from "@/lib/site/settings";

/**
 * 인가 서버 안내(RFC 8414, MYH-301). 허락을 청하는 주소 · 토큰 창구 · 앱 등록 창구와,
 * PKCE(S256)만 받는다는 것을 알린다. MCP 서버를 켜지 않았으면 없는 주소로 답한다.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await mcpOn())) return new Response(null, { status: 404 });
  return Response.json(authorizationServerMetadata(site.url), { headers: { "cache-control": "no-store" } });
}
