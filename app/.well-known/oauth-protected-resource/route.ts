import { protectedResourceMetadata } from "@/lib/oauth/protocol";
import { site } from "@/lib/site";
import { mcpOn } from "@/lib/site/settings";

/**
 * MCP 서버의 자원 안내(RFC 9728, MYH-301). AI 도구가 「이 서버의 토큰은 어디서 받나」 를
 * 여기서 읽는다. `/api/mcp` 가 401 로 답할 때 이 문서의 주소를 알려 준다.
 * MCP 서버를 켜지 않았으면 없는 주소로 답한다.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await mcpOn())) return new Response(null, { status: 404 });
  return Response.json(protectedResourceMetadata(site.url), { headers: { "cache-control": "no-store" } });
}
