import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { eventList } from "@/lib/api/my-space";

/**
 * 홈페이지 API · 일정(MYH-247). 내 공간 › 일정 과 같은 구글 캘린더를 읽기만 한다.
 *
 *   GET  ?from=2026-10-13&days=7(최대 62). 비우면 오늘부터 7일
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  const params = new URL(request.url).searchParams;
  const found = await eventList(params.get("from"), params.get("days"));
  logApi(request, `${found.from} +${found.days}d`);
  return Response.json(found);
}
