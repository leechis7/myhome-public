import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { meetingList } from "@/lib/api/my-space";
import { hasSecretKey } from "@/lib/security/secret-crypto";

/**
 * 홈페이지 API · 회의(MYH-282). 토큰이 있어야 한다. 읽기 전용.
 *
 *   GET   최근 회의부터(?limit=20, 최대 100). 요약 · 대본은 /api/v1/meetings/{id}
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  const found = await meetingList(new URL(request.url).searchParams.get("limit"));
  logApi(request, `list ${found.meetings.length}`);
  return Response.json(found);
}
