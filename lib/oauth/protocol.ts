import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * MCP 서버의 OAuth(MYH-301)에서 DB 를 보지 않는 부분. ChatGPT · Claude 앱은 토큰을 적어
 * 넣을 칸이 없어, 관리자가 로그인해 「허락」 하면 토큰을 내주는 이 길로 연결한다.
 *
 * 홈페이지가 자원 서버(`/api/mcp`)이자 인가 서버다. 따르는 것:
 * - 안내 문서: RFC 9728(자원) · RFC 8414(인가 서버)
 * - 앱 등록: RFC 7591(Dynamic Client Registration). 비밀값 없는 공개 클라이언트만
 * - 인가 코드 + PKCE(S256), 답에 발급자(`iss`, RFC 9207), 갱신 토큰은 쓸 때마다 바꾼다
 *
 * 앱이 스스로를 주소로 밝히는 방식(Client ID Metadata Document)은 두지 않았다 - 서버가
 * 바깥 주소를 받아 와야 해서다. 두 앱 모두 등록 방식으로도 붙는다.
 */

/** 이 서버가 주는 권한. 하나뿐이다 */
export const SCOPE = "mcp";
/** 갱신 토큰을 달라는 표시. 청하지 않아도 갱신 토큰은 준다 */
const OFFLINE = "offline_access";

/** 인가 코드는 2분 안에 한 번만 */
export const CODE_TTL_MS = 2 * 60 * 1000;
/** 접근 토큰은 1시간 */
export const ACCESS_TTL_MS = 60 * 60 * 1000;
/** 갱신 토큰은 90일. 갱신할 때마다 다시 90일 */
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** 바꾼 직후 앞의 갱신 토큰을 받아 주는 시간. 답이 가다 끊겨 다시 내는 일을 봐준다 */
export const REFRESH_GRACE_MS = 60 * 1000;

const MAX_URI = 2000;
const MAX_NAME = 100;
const MAX_REDIRECTS = 10;

/** 자원 주소. 토큰은 이 주소 하나에만 쓴다 */
export function mcpResource(siteUrl: string) {
  return `${siteUrl}/api/mcp`;
}

/** 자원 안내 문서의 주소. 401 답이 이것을 알려 준다 */
export function resourceMetadataUrl(siteUrl: string) {
  return `${siteUrl}/.well-known/oauth-protected-resource/api/mcp`;
}

/** 자원 안내(RFC 9728): 이 자원의 토큰은 어느 인가 서버가 내주나 */
export function protectedResourceMetadata(siteUrl: string) {
  return {
    resource: mcpResource(siteUrl),
    authorization_servers: [siteUrl],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
  };
}

/** 인가 서버 안내(RFC 8414). 발급자(issuer)는 사이트 주소다 */
export function authorizationServerMetadata(siteUrl: string) {
  return {
    issuer: siteUrl,
    authorization_endpoint: `${siteUrl}/oauth/authorize`,
    token_endpoint: `${siteUrl}/oauth/token`,
    registration_endpoint: `${siteUrl}/oauth/register`,
    scopes_supported: [SCOPE, OFFLINE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}

/** 401 답의 WWW-Authenticate. 토큰을 냈는데 틀렸으면 invalid_token 을 덧붙인다 */
export function wwwAuthenticate(siteUrl: string, presented: boolean) {
  const params = [
    ...(presented ? ['error="invalid_token"'] : []),
    `resource_metadata="${resourceMetadataUrl(siteUrl)}"`,
    `scope="${SCOPE}"`,
  ];
  return `Bearer ${params.join(", ")}`;
}

/** 무작위 비밀값. 앞머리로 종류를 가린다(mha_ 접근 · mhr_ 갱신 · mhc_ 코드) */
export function newSecret(prefix: "mha" | "mhr" | "mhc") {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

export function newClientId() {
  return `mcp_${randomBytes(16).toString("base64url")}`;
}

/** 갱신할 때마다 새로 뽑는 무작위 값. DB 에 그대로 둔다 */
export function newNonce() {
  return randomBytes(16).toString("base64url");
}

/**
 * 갱신으로 내줄 새 토큰. 무작위로 뽑지 않고 「앞의 갱신 토큰 + 그때 뽑은 무작위 값」 에서 만든다.
 * 앱이 같은 갱신 토큰을 잠깐 사이 두 번 내면(동시에 두 요청, 답이 가다 끊겨 다시 냄) 두 번 다
 * 같은 토큰을 받는다 - 서로 다른 토큰을 주면 앱이 버려진 쪽을 쥐고 연결이 끊긴다.
 *
 * 앞의 갱신 토큰(앱만 안다)과 무작위 값(DB 에만 있다)이 둘 다 있어야 만들 수 있다. 옛 토큰을
 * 훔쳐도, DB 가 새도, 그 하나로는 다음 토큰을 알 수 없다
 */
export function nextTokens(refreshToken: string, nonce: string) {
  const make = (kind: string) => createHmac("sha256", refreshToken).update(`${kind}:${nonce}`).digest("base64url");
  return { accessToken: `mha_${make("access")}`, refreshToken: `mhr_${make("refresh")}` };
}

/** 저장은 sha256 만 한다 */
export function hashSecret(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

/** PKCE(S256): code_verifier 의 sha256 이 허락을 청할 때 낸 code_challenge 와 같은가 */
export function pkceMatches(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const made = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const given = Buffer.from(challenge);
  return made.length === given.length && timingSafeEqual(made, given);
}

function loopback(url: URL) {
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** 등록할 수 있는 돌아갈 주소인가: https, 또는 이 컴퓨터(http://localhost …). 조각(#)은 안 된다 */
export function validRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_URI) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  return url.protocol === "https:" || loopback(url);
}

/**
 * 청한 돌아갈 주소가 등록한 것인가. 글자까지 같아야 한다. 이 컴퓨터로 돌아가는 주소
 * (http://localhost …)는 앱이 그때그때 포트를 잡으므로 포트만 다른 것은 받는다(RFC 8252)
 */
export function redirectAllowed(registered: string[], asked: string) {
  if (registered.includes(asked)) return true;
  let want: URL;
  try {
    want = new URL(asked);
  } catch {
    return false;
  }
  if (!loopback(want) || want.hash) return false;
  return registered.some((uri) => {
    try {
      const have = new URL(uri);
      return (
        loopback(have) &&
        have.hostname === want.hostname &&
        have.pathname === want.pathname &&
        have.search === want.search
      );
    } catch {
      return false;
    }
  });
}

/** 화면에 보일 글로. 제어 문자를 빼고 길이를 자른다 - 앱이 적어 낸 이름은 믿을 수 없다 */
function cleanName(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, MAX_NAME);
}

export type Registration = { name: string; redirectUris: string[] };
export type OAuthFailure = { error: string; description: string };

/** 등록 요청(RFC 7591) 읽기. 돌아갈 주소와 이름만 쓴다 */
export function readRegistration(body: unknown): Registration | OAuthFailure {
  const data = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const uris = data.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECTS) {
    return { error: "invalid_redirect_uri", description: `redirect_uris must list 1 to ${MAX_REDIRECTS} URIs` };
  }
  if (!uris.every(validRedirectUri)) {
    return { error: "invalid_redirect_uri", description: "redirect_uris must be https or http loopback URIs" };
  }
  return { name: cleanName(data.client_name) || "이름 없는 앱", redirectUris: [...new Set(uris)] };
}

/** 등록 답(RFC 7591). 비밀값은 주지 않는다 - 공개 클라이언트다 */
export function registrationReply(client: { id: string; name: string; redirectUris: string[]; createdAt: Date }) {
  return {
    client_id: client.id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: client.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** 줄 권한. 아는 것만 준다 - 청하지 않아도 mcp 는 준다 */
export function grantScope(asked: string | null) {
  const wants = (asked ?? "").split(/\s+/).filter(Boolean);
  return wants.includes(OFFLINE) ? `${SCOPE} ${OFFLINE}` : SCOPE;
}

/**
 * 앱으로 돌려보낼 주소. 코드나 오류를 싣고, 앱이 준 state 와 발급자(iss)를 늘 함께 싣는다.
 * 발급자는 오류 답에도 싣는다 - 다른 인가 서버의 답을 섞어 넣는 공격을 앱이 가려낸다
 */
export function backUrl(redirectUri: string, state: string | null, issuer: string, params: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

export type AuthorizeRequest = {
  clientId: string;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  scope: string;
};

export type AuthorizeRead =
  /** 앱이나 돌아갈 주소를 믿을 수 없다. 돌려보내지 않고 화면에서 멈춘다 */
  | { kind: "stop"; message: string }
  /** 요청이 틀렸다. 오류를 싣고 앱으로 돌려보낸다 */
  | { kind: "back"; url: string }
  | { kind: "ok"; request: AuthorizeRequest };

/**
 * 허락을 청하는 요청 읽기. 돌아갈 주소가 등록한 것과 다르면 절대 그 주소로 보내지 않는다 -
 * 코드를 남의 주소로 흘리게 된다
 */
export function readAuthorize(
  params: URLSearchParams,
  client: { id: string; redirectUris: string[] } | null,
  siteUrl: string,
): AuthorizeRead {
  if (!client) return { kind: "stop", message: "등록되지 않은 앱입니다. AI 도구에서 연결을 처음부터 다시 해 주세요." };
  const redirectUri = params.get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectUri || !redirectAllowed(client.redirectUris, redirectUri)) {
    return { kind: "stop", message: "돌아갈 주소가 앱이 등록한 것과 다릅니다." };
  }
  const state = params.get("state");
  const back = (error: string, description: string) =>
    ({ kind: "back", url: backUrl(redirectUri, state, siteUrl, { error, error_description: description }) }) as const;

  if (params.get("response_type") !== "code") return back("unsupported_response_type", "response_type must be code");
  const challenge = params.get("code_challenge") ?? "";
  if (!/^[A-Za-z0-9\-_]{43}$/.test(challenge)) return back("invalid_request", "code_challenge (S256) is required");
  if ((params.get("code_challenge_method") ?? "plain") !== "S256") {
    return back("invalid_request", "code_challenge_method must be S256");
  }
  const resource = params.get("resource");
  if (resource !== null && resource.replace(/\/+$/, "") !== mcpResource(siteUrl)) {
    return back("invalid_target", "resource must be this MCP server");
  }
  return {
    kind: "ok",
    request: {
      clientId: client.id,
      redirectUri,
      state,
      codeChallenge: challenge,
      scope: grantScope(params.get("scope")),
    },
  };
}

/** 토큰 창구의 오류 답(RFC 6749 5.2) */
export function tokenError(error: string, description: string, status = 400) {
  return new Response(JSON.stringify({ error, error_description: description }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" },
  });
}

/** expiresIn 은 접근 토큰의 남은 시간(초). 없으면 방금 만든 것이다 */
export type Tokens = { accessToken: string; refreshToken: string; scope: string; expiresIn?: number };

/** 토큰 창구의 답 */
export function tokenReply(tokens: Tokens) {
  return new Response(
    JSON.stringify({
      access_token: tokens.accessToken,
      token_type: "Bearer",
      expires_in: tokens.expiresIn ?? Math.floor(ACCESS_TTL_MS / 1000),
      refresh_token: tokens.refreshToken,
      scope: tokens.scope,
    }),
    { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" } },
  );
}

/**
 * 요청 본문을 한도까지만 읽는다. 넘으면 그만 읽고 null - 등록 · 토큰 창구는 로그인 없이
 * 누구나 부를 수 있어, 큰 본문을 통째로 메모리에 올리지 않는다
 */
export async function readLimited(request: Request, maxBytes: number) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** 요청의 Bearer 토큰. 없으면 null */
export function bearerToken(request: Request) {
  return (request.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
}
