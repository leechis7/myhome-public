import { apiAuthorized, logApi } from "@/lib/api/auth";
import {
  createLimiter,
  handleMcpPost,
  methodNotAllowed,
  originAllowed,
  originDenied,
} from "@/lib/mcp/protocol";
import { MCP_INSTRUCTIONS, MCP_TOOLS } from "@/lib/mcp/tools";
import { bearerToken, wwwAuthenticate } from "@/lib/oauth/protocol";
import { accessGranted } from "@/lib/oauth/store";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import { site } from "@/lib/site";
import { appVersion } from "@/lib/site/app-version";
import { mcpOn } from "@/lib/site/settings";

/**
 * MCP 서버(MYH-301). AI 도구가 이 주소 하나로 할 일 · 메모 · 일정 · 회의 기록 · 글 초안을
 * 다룬다. 프로토콜은 lib/mcp/protocol.ts, 도구는 lib/mcp/tools.ts. 들어오는 길은 둘이다.
 *
 * - 홈페이지 API 와 같은 토큰(Authorization: Bearer mh_…): Claude Code · 오픈클로
 * - OAuth 로 받은 접근 토큰(mha_…): ChatGPT · Claude 앱. 관리자가 로그인해 허락한 앱만 받는다
 *   (lib/oauth). 토큰 없이 오면 401 과 함께 받는 곳을 알려 준다
 *
 * 환경설정의 스위치(MCP_SERVER, 처음은 끔)를 켜야 열린다 - 꺼져 있으면 없는 주소로 답한다.
 */
export const dynamic = "force-dynamic";

/** 도구는 1분에 60번까지. AI 가 같은 도구를 끝없이 부르는 일을 막는다 */
const allow = createLimiter(60, 60_000);

const notFound = () => new Response(null, { status: 404 });

async function authorized(request: Request) {
  if (await apiAuthorized(request)) return true;
  const token = bearerToken(request);
  return token?.startsWith("mha_") ? accessGranted(token) : false;
}

export async function POST(request: Request) {
  if (!(await mcpOn())) return notFound();
  if (!originAllowed(request.headers.get("origin"), site.url, process.env.NODE_ENV !== "production")) {
    return originDenied();
  }
  if (!(await authorized(request))) {
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: { "www-authenticate": wwwAuthenticate(site.url, bearerToken(request) !== null) } },
    );
  }
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  return handleMcpPost(request, {
    info: { name: "myhome", title: "myhome", version: appVersion() ?? "0.0.0" },
    instructions: MCP_INSTRUCTIONS,
    tools: MCP_TOOLS,
    log: (line) => logApi(request, line),
    allow,
  });
}

/** 스트림(GET) · 세션 끝내기(DELETE)는 쓰지 않는다 */
export async function GET() {
  return (await mcpOn()) ? methodNotAllowed() : notFound();
}

export async function DELETE() {
  return (await mcpOn()) ? methodNotAllowed() : notFound();
}
