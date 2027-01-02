import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { createDraft } from "@/lib/api/my-space";

/**
 * 홈페이지 API · 글 초안(MYH-247). 임시저장으로만 넣는다 - 공개는 사람이 관리
 * 화면에서 한다. 고치기 · 지우기는 없다.
 *
 *   POST  { kind: "post" | "note", title?, content, tags?: string[] }
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const made = await createDraft(body);
  if ("error" in made) return Response.json(made, { status: 400 });
  logApi(request, `${made.kind} draft #${made.id}`);
  return Response.json(made, { status: 201 });
}
