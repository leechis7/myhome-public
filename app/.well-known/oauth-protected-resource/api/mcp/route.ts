/**
 * 자원 안내의 경로 붙은 주소(RFC 9728, MYH-301). 자원이 `/api/mcp` 라서 AI 도구는
 * `/.well-known/oauth-protected-resource/api/mcp` 를 먼저 찾는다. 내용은 뿌리 주소와 같다.
 */
export { GET } from "../../route";

// 설정은 다시 내보낼 수 없다(Next.js 가 이 파일에서 바로 읽는다)
export const dynamic = "force-dynamic";
