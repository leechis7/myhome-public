import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  authorizationServerMetadata,
  backUrl,
  bearerToken,
  grantScope,
  hashSecret,
  mcpResource,
  newNonce,
  newSecret,
  nextTokens,
  pkceMatches,
  protectedResourceMetadata,
  readLimited,
  readAuthorize,
  readRegistration,
  redirectAllowed,
  registrationReply,
  tokenError,
  tokenReply,
  validRedirectUri,
  wwwAuthenticate,
} from "@/lib/oauth/protocol";

/**
 * MCP 서버의 OAuth(MYH-301) 가운데 DB 를 보지 않는 부분. 돌아갈 주소를 엄격히 견주는지,
 * PKCE 를 지키는지, 잘못된 요청을 어디로 돌려보내는지(또는 멈추는지)를 본다.
 */

const SITE = "https://example.test";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const CLIENT = { id: "mcp_abc", redirectUris: ["https://chat.example/callback"] };

function authorize(over: Record<string, string | null> = {}) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT.id,
    redirect_uri: CLIENT.redirectUris[0],
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "xyz",
    scope: "mcp",
    resource: `${SITE}/api/mcp`,
  });
  for (const [key, value] of Object.entries(over)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return params;
}

describe("안내 문서", () => {
  it("자원 안내는 자원 주소와 인가 서버를 알린다", () => {
    expect(protectedResourceMetadata(SITE)).toEqual({
      resource: "https://example.test/api/mcp",
      authorization_servers: ["https://example.test"],
      scopes_supported: ["mcp"],
      bearer_methods_supported: ["header"],
    });
  });

  it("인가 서버 안내의 발급자는 사이트 주소이고, PKCE 는 S256 · 공개 클라이언트만 받는다", () => {
    const meta = authorizationServerMetadata(SITE);
    expect(meta.issuer).toBe(SITE);
    expect(meta.authorization_endpoint).toBe(`${SITE}/oauth/authorize`);
    expect(meta.token_endpoint).toBe(`${SITE}/oauth/token`);
    expect(meta.registration_endpoint).toBe(`${SITE}/oauth/register`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.token_endpoint_auth_methods_supported).toEqual(["none"]);
    expect(meta.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(meta.authorization_response_iss_parameter_supported).toBe(true);
    // 갱신 토큰을 청하는 표시는 인가 서버 안내에만 둔다(자원 안내에는 두지 않는다)
    expect(meta.scopes_supported).toEqual(["mcp", "offline_access"]);
  });

  it("401 답은 자원 안내의 주소를 알려 주고, 틀린 토큰에는 invalid_token 을 붙인다", () => {
    expect(wwwAuthenticate(SITE, false)).toBe(
      'Bearer resource_metadata="https://example.test/.well-known/oauth-protected-resource/api/mcp", scope="mcp"',
    );
    expect(wwwAuthenticate(SITE, true)).toBe(
      'Bearer error="invalid_token", resource_metadata="https://example.test/.well-known/oauth-protected-resource/api/mcp", scope="mcp"',
    );
  });
});

describe("비밀값과 PKCE", () => {
  it("비밀값은 종류마다 앞머리가 다르고 매번 다르다", () => {
    const a = newSecret("mha");
    expect(a).toMatch(/^mha_[A-Za-z0-9_-]{43}$/);
    expect(newSecret("mha")).not.toBe(a);
    expect(hashSecret(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("code_verifier 의 sha256 이 code_challenge 와 같아야 한다", () => {
    expect(pkceMatches(VERIFIER, CHALLENGE)).toBe(true);
    expect(pkceMatches(`${VERIFIER}x`, CHALLENGE)).toBe(false);
    expect(pkceMatches(VERIFIER, CHALLENGE.slice(1))).toBe(false);
  });

  it("너무 짧거나 못 쓰는 글자가 든 code_verifier 는 받지 않는다", () => {
    expect(pkceMatches("short", createHash("sha256").update("short").digest("base64url"))).toBe(false);
    const bad = `${"a".repeat(42)}!`;
    expect(pkceMatches(bad, createHash("sha256").update(bad).digest("base64url"))).toBe(false);
  });
});

describe("돌아갈 주소", () => {
  it("https 와 이 컴퓨터(http://localhost …)만 등록할 수 있다", () => {
    expect(validRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(validRedirectUri("http://localhost:3118/callback")).toBe(true);
    expect(validRedirectUri("http://127.0.0.1/callback")).toBe(true);
    expect(validRedirectUri("http://evil.example/callback")).toBe(false);
    expect(validRedirectUri("https://a.example/cb#frag")).toBe(false);
    expect(validRedirectUri("https://user:pw@a.example/cb")).toBe(false);
    expect(validRedirectUri("javascript:alert(1)")).toBe(false);
    expect(validRedirectUri("not a url")).toBe(false);
    expect(validRedirectUri(123)).toBe(false);
  });

  it("등록한 것과 글자까지 같아야 한다", () => {
    const registered = ["https://chat.example/callback"];
    expect(redirectAllowed(registered, "https://chat.example/callback")).toBe(true);
    expect(redirectAllowed(registered, "https://chat.example/callback/")).toBe(false);
    expect(redirectAllowed(registered, "https://chat.example/callback?x=1")).toBe(false);
    expect(redirectAllowed(registered, "https://chat.example.evil.test/callback")).toBe(false);
    expect(redirectAllowed(registered, "https://chat.example:8443/callback")).toBe(false);
  });

  it("이 컴퓨터로 돌아가는 주소는 포트만 달라도 받는다", () => {
    const registered = ["http://localhost/callback"];
    expect(redirectAllowed(registered, "http://localhost:3118/callback")).toBe(true);
    expect(redirectAllowed(registered, "http://localhost:3118/other")).toBe(false);
    expect(redirectAllowed(registered, "http://127.0.0.1:3118/callback")).toBe(false);
    expect(redirectAllowed(registered, "https://localhost:3118/callback")).toBe(false);
  });
});

describe("앱 등록", () => {
  it("돌아갈 주소와 이름을 읽는다", () => {
    expect(
      readRegistration({
        client_name: "  ChatGPT\n",
        redirect_uris: ["https://chat.example/callback", "https://chat.example/callback"],
        token_endpoint_auth_method: "client_secret_post",
      }),
    ).toEqual({ name: "ChatGPT", redirectUris: ["https://chat.example/callback"] });
  });

  it("이름이 없으면 「이름 없는 앱」, 길면 자른다", () => {
    expect(readRegistration({ redirect_uris: ["https://a.example/cb"] })).toMatchObject({ name: "이름 없는 앱" });
    const long = readRegistration({ client_name: "가".repeat(500), redirect_uris: ["https://a.example/cb"] });
    expect("name" in long && long.name.length).toBe(100);
  });

  it("돌아갈 주소가 없거나 받을 수 없는 것이면 거절한다", () => {
    for (const body of [null, {}, { redirect_uris: [] }, { redirect_uris: "https://a.example/cb" }, { redirect_uris: ["http://evil.example/cb"] }]) {
      expect(readRegistration(body)).toMatchObject({ error: "invalid_redirect_uri" });
    }
    expect(readRegistration({ redirect_uris: Array.from({ length: 11 }, (_, i) => `https://a.example/${i}`) })).toMatchObject({
      error: "invalid_redirect_uri",
    });
  });

  it("답에 비밀값을 싣지 않는다", () => {
    const reply = registrationReply({
      id: "mcp_abc",
      name: "ChatGPT",
      redirectUris: ["https://chat.example/callback"],
      createdAt: new Date("2026-12-23T00:00:00Z"),
    });
    expect(reply).toEqual({
      client_id: "mcp_abc",
      client_id_issued_at: 1797984000,
      client_name: "ChatGPT",
      redirect_uris: ["https://chat.example/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(reply).not.toHaveProperty("client_secret");
  });
});

describe("허락을 청하는 요청", () => {
  it("맞는 요청은 받는다", () => {
    expect(readAuthorize(authorize(), CLIENT, SITE)).toEqual({
      kind: "ok",
      request: {
        clientId: "mcp_abc",
        redirectUri: "https://chat.example/callback",
        state: "xyz",
        codeChallenge: CHALLENGE,
        scope: "mcp",
      },
    });
  });

  it("모르는 앱 · 등록하지 않은 돌아갈 주소면 돌려보내지 않고 멈춘다", () => {
    expect(readAuthorize(authorize(), null, SITE).kind).toBe("stop");
    expect(readAuthorize(authorize({ redirect_uri: "https://evil.test/steal" }), CLIENT, SITE).kind).toBe("stop");
  });

  it("돌아갈 주소를 내지 않으면, 등록한 것이 하나일 때만 그것을 쓴다", () => {
    expect(readAuthorize(authorize({ redirect_uri: null }), CLIENT, SITE).kind).toBe("ok");
    const two = { id: "mcp_abc", redirectUris: ["https://a.example/cb", "https://b.example/cb"] };
    expect(readAuthorize(authorize({ redirect_uri: null }), two, SITE).kind).toBe("stop");
  });

  it("그 밖의 잘못은 오류 · state · 발급자를 싣고 앱으로 돌려보낸다", () => {
    const cases: [Record<string, string | null>, string][] = [
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ code_challenge: null }, "invalid_request"],
      [{ code_challenge: "short" }, "invalid_request"],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge_method: null }, "invalid_request"],
      [{ resource: "https://other.test/api/mcp" }, "invalid_target"],
    ];
    for (const [over, error] of cases) {
      const read = readAuthorize(authorize(over), CLIENT, SITE);
      expect(read.kind).toBe("back");
      if (read.kind !== "back") continue;
      const url = new URL(read.url);
      expect(url.origin + url.pathname).toBe("https://chat.example/callback");
      expect(url.searchParams.get("error")).toBe(error);
      expect(url.searchParams.get("state")).toBe("xyz");
      expect(url.searchParams.get("iss")).toBe(SITE);
      expect(url.searchParams.has("code")).toBe(false);
    }
  });

  it("자원(resource)은 내지 않아도 되고, 끝의 / 는 봐준다", () => {
    expect(readAuthorize(authorize({ resource: null }), CLIENT, SITE).kind).toBe("ok");
    expect(readAuthorize(authorize({ resource: `${mcpResource(SITE)}/` }), CLIENT, SITE).kind).toBe("ok");
  });

  it("권한은 아는 것만 준다", () => {
    expect(grantScope(null)).toBe("mcp");
    expect(grantScope("admin everything")).toBe("mcp");
    expect(grantScope("mcp offline_access")).toBe("mcp offline_access");
    const read = readAuthorize(authorize({ scope: "openid offline_access" }), CLIENT, SITE);
    expect(read.kind === "ok" && read.request.scope).toBe("mcp offline_access");
  });
});

describe("앱으로 돌려보내는 주소", () => {
  it("코드 · state · 발급자를 싣고, 원래 있던 쿼리는 남긴다", () => {
    const url = new URL(backUrl("https://chat.example/cb?keep=1", "s t", SITE, { code: "mhc_1" }));
    expect(url.searchParams.get("keep")).toBe("1");
    expect(url.searchParams.get("code")).toBe("mhc_1");
    expect(url.searchParams.get("state")).toBe("s t");
    expect(url.searchParams.get("iss")).toBe(SITE);
  });

  it("state 가 없었으면 싣지 않는다", () => {
    expect(new URL(backUrl("https://chat.example/cb", null, SITE, { code: "c" })).searchParams.has("state")).toBe(false);
  });
});

describe("토큰 창구의 답", () => {
  it("토큰은 캐시하지 않게 답한다", async () => {
    const response = tokenReply({ accessToken: "mha_a", refreshToken: "mhr_r", scope: "mcp" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      access_token: "mha_a",
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "mhr_r",
      scope: "mcp",
    });
  });

  it("오류는 error · error_description 으로 답한다", async () => {
    const response = tokenError("invalid_grant", "code is invalid or expired");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_grant", error_description: "code is invalid or expired" });
    expect(tokenError("invalid_client", "unknown client", 401).status).toBe(401);
  });

  it("요청의 Bearer 토큰을 읽는다", () => {
    const request = (value?: string) =>
      new Request("https://example.test/api/mcp", { headers: value ? { authorization: value } : {} });
    expect(bearerToken(request("Bearer mha_x"))).toBe("mha_x");
    expect(bearerToken(request("bearer mha_x"))).toBe("mha_x");
    expect(bearerToken(request("Basic abc"))).toBeNull();
    expect(bearerToken(request())).toBeNull();
  });
});

describe("요청 본문 읽기", () => {
  const post = (body: string) => new Request("https://example.test/oauth/token", { method: "POST", body });

  it("한도 안이면 그대로 읽는다", async () => {
    expect(await readLimited(post("grant_type=refresh_token"), 100)).toBe("grant_type=refresh_token");
    expect(await readLimited(post("가나다"), 9)).toBe("가나다");
  });

  it("한도를 넘으면 null, 본문이 없으면 빈 글", async () => {
    expect(await readLimited(post("x".repeat(101)), 100)).toBeNull();
    expect(await readLimited(post("가나다라"), 9)).toBeNull();
    expect(await readLimited(new Request("https://example.test/oauth/token", { method: "POST" }), 100)).toBe("");
  });
});

describe("갱신으로 내주는 토큰", () => {
  it("같은 갱신 토큰 · 같은 무작위 값이면 같은 토큰이 나온다", () => {
    const a = nextTokens("mhr_old", "nonce-1");
    expect(nextTokens("mhr_old", "nonce-1")).toEqual(a);
    expect(a.accessToken).toMatch(/^mha_[A-Za-z0-9_-]{43}$/);
    expect(a.refreshToken).toMatch(/^mhr_[A-Za-z0-9_-]{43}$/);
    expect(a.accessToken.slice(4)).not.toBe(a.refreshToken.slice(4));
  });

  it("갱신 토큰이나 무작위 값이 다르면 다른 토큰이 나온다", () => {
    const a = nextTokens("mhr_old", "nonce-1");
    expect(nextTokens("mhr_old", "nonce-2").refreshToken).not.toBe(a.refreshToken);
    expect(nextTokens("mhr_other", "nonce-1").refreshToken).not.toBe(a.refreshToken);
    expect(newNonce()).not.toBe(newNonce());
  });

  it("다시 주는 답에는 접근 토큰의 남은 시간을 싣는다", async () => {
    const response = tokenReply({ accessToken: "mha_a", refreshToken: "mhr_r", scope: "mcp", expiresIn: 3572 });
    expect((await response.json()).expires_in).toBe(3572);
  });
});
