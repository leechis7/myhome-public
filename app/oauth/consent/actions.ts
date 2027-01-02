"use server";

import { backUrl, readAuthorize } from "@/lib/oauth/protocol";
import { createCode, findClient } from "@/lib/oauth/store";
import { requireAdmin } from "@/lib/security/auth";
import { site } from "@/lib/site";
import { mcpOn } from "@/lib/site/settings";

/**
 * 동의 화면의 「허락」 · 「거절」(MYH-301). 화면이 보여 준 요청을 그대로 받아 다시 확인한다 -
 * 화면에서 온 값은 믿지 않는다. 돌려보낼 주소를 돌려주고, 화면이 그리로 넘어간다
 * (폼으로 바로 넘기면 CSP 의 form-action 'self' 에 막힌다).
 */
export async function decideConsent(query: string, allow: boolean): Promise<{ url?: string; error?: string }> {
  await requireAdmin();
  if (!(await mcpOn())) return { error: "MCP 서버가 꺼져 있습니다." };
  const params = new URLSearchParams(query);
  const read = readAuthorize(params, await findClient(params.get("client_id")), site.url);
  if (read.kind === "stop") return { error: read.message };
  if (read.kind === "back") return { url: read.url };
  const { redirectUri, state } = read.request;
  if (!allow) {
    return {
      url: backUrl(redirectUri, state, site.url, {
        error: "access_denied",
        error_description: "The owner declined the request",
      }),
    };
  }
  const code = await createCode(read.request);
  console.info(`[oauth] ${new Date().toISOString()} 허락 ${read.request.clientId}`);
  return { url: backUrl(redirectUri, state, site.url, { code }) };
}
