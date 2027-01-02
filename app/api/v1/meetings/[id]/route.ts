import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { meetingDetail } from "@/lib/api/my-space";
import { hasSecretKey } from "@/lib/security/secret-crypto";

/**
 * 홈페이지 API · 회의 하나(MYH-282). 토큰이 있어야 한다. 읽기 전용.
 *
 *   GET   제목 · 요약 · 회의록(MYH-287) · 대본(조각을 차례대로 이은 글) · 오픈클로에 맡긴 결과
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  const { id } = await params;
  const found = await meetingDetail(id);
  logApi(request, `get #${id}${found ? "" : " (없음)"}`);
  if (!found) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(found);
}
