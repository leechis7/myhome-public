import { apiAuthorized, logApi, unauthorized } from "@/lib/api/auth";
import { createMemo, memoList } from "@/lib/api/my-space";
import { hasSecretKey } from "@/lib/security/secret-crypto";

/**
 * 홈페이지 API · 메모(MYH-247). 토큰이 있어야 한다.
 *
 *   GET   최근 메모(?limit=20, 최대 100)
 *   POST  { text }
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  const found = await memoList(new URL(request.url).searchParams.get("limit"));
  logApi(request, `list ${found.memos.length}`);
  return Response.json(found);
}

export async function POST(request: Request) {
  if (!(await apiAuthorized(request))) return unauthorized();
  if (!hasSecretKey()) return Response.json({ error: "no SECRETS_KEY" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const made = await createMemo(body?.text);
  if ("error" in made) return Response.json(made, { status: 400 });
  logApi(request, `add #${made.id}`);
  return Response.json(made, { status: 201 });
}
