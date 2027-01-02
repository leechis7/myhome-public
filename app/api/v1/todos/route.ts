import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { createTodo, todoList } from "@/lib/api/my-space";
import { hasSecretKey } from "@/lib/security/secret-crypto";

/**
 * 홈페이지 API · 할 일(MYH-247). 토큰(Authorization: Bearer …)이 있어야 한다.
 *
 *   GET   남은 할 일(마감이 이른 것부터)과 끝낸 것 최근 30개
 *   POST  { text } 또는 { title, startOn?, dueOn?, startTime?, endTime? }
 *         text 만 주면 날짜 · 시각을 글에서 읽는다(할 일 화면과 같다)
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  logApi(request, "list");
  return Response.json(await todoList());
}

export async function POST(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const made = await createTodo(body);
  if ("error" in made) return Response.json(made, { status: 400 });
  logApi(request, `add #${made.id}`);
  return Response.json(made, { status: 201 });
}
