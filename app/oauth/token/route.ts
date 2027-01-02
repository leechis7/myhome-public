import { readLimited, tokenError, tokenReply } from "@/lib/oauth/protocol";
import { exchangeCode, findClient, refreshTokens } from "@/lib/oauth/store";
import { mcpOn } from "@/lib/site/settings";

/**
 * 토큰 창구(MYH-301). 인가 코드를 토큰으로 바꾸고(authorization_code), 갱신 토큰으로 새
 * 토큰을 준다(refresh_token). 앱은 비밀값이 없는 공개 클라이언트라 PKCE 로 지킨다.
 * 더는 쓸 수 없는 코드 · 갱신 토큰에는 invalid_grant 로 답한다 - 앱이 다시 허락을 받는다.
 */
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 20_000;

/** 요청 본문. 표준은 폼(x-www-form-urlencoded)이다. JSON 으로 보내는 앱도 받아 준다 */
async function readForm(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  const raw = await readLimited(request, MAX_BODY_BYTES);
  if (raw === null) return null;
  if (type.includes("application/json")) {
    try {
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null) return null;
      const form = new URLSearchParams();
      for (const [key, value] of Object.entries(data)) if (typeof value === "string") form.set(key, value);
      return form;
    } catch {
      return null;
    }
  }
  return new URLSearchParams(raw);
}

export async function POST(request: Request) {
  if (!(await mcpOn())) return new Response(null, { status: 404 });
  const form = await readForm(request);
  if (!form) return tokenError("invalid_request", "request body could not be read");
  const clientId = form.get("client_id");
  if (!clientId) return tokenError("invalid_request", "client_id is required");
  if (!(await findClient(clientId))) return tokenError("invalid_client", "unknown client", 401);

  const grantType = form.get("grant_type");
  if (grantType === "authorization_code") {
    const code = form.get("code");
    const verifier = form.get("code_verifier");
    if (!code || !verifier) return tokenError("invalid_request", "code and code_verifier are required");
    const made = await exchangeCode({ code, clientId, redirectUri: form.get("redirect_uri"), verifier });
    if ("error" in made) return tokenError(made.error, made.description);
    console.info(`[oauth] ${new Date().toISOString()} 토큰 발급 ${clientId}`);
    return tokenReply(made);
  }
  if (grantType === "refresh_token") {
    const refreshToken = form.get("refresh_token");
    if (!refreshToken) return tokenError("invalid_request", "refresh_token is required");
    const made = await refreshTokens({ refreshToken, clientId });
    if ("error" in made) return tokenError(made.error, made.description);
    return tokenReply(made);
  }
  return tokenError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
}
