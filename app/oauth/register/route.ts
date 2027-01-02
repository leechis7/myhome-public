import { readLimited, readRegistration, registrationReply } from "@/lib/oauth/protocol";
import { registerClient } from "@/lib/oauth/store";
import { mcpOn } from "@/lib/site/settings";

/**
 * 앱 등록 창구(RFC 7591, MYH-301). ChatGPT · Claude 앱이 연결을 시작할 때 스스로 부른다.
 * 누구나 부를 수 있지만 등록만으로는 아무것도 못 한다 - 관리자가 로그인해 허락해야 토큰이
 * 나간다. 허락받지 못한 등록은 하루 뒤 지우고, 수에 한도를 둔다(lib/oauth/store.ts).
 */
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 20_000;

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export async function POST(request: Request) {
  if (!(await mcpOn())) return new Response(null, { status: 404 });
  const raw = await readLimited(request, MAX_BODY_BYTES);
  let body: unknown = null;
  if (raw !== null) {
    try {
      body = JSON.parse(raw);
    } catch {
      // 아래에서 잘못된 요청으로 답한다
    }
  }
  const registration = readRegistration(body);
  if ("error" in registration) {
    return json({ error: registration.error, error_description: registration.description }, 400);
  }
  const client = await registerClient(registration);
  if (!client) {
    return json({ error: "temporarily_unavailable", error_description: "too many registered clients" }, 503);
  }
  console.info(`[oauth] ${new Date().toISOString()} 앱 등록 ${client.id}`);
  return json(registrationReply(client), 201);
}
