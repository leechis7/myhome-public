import { and, asc, count, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { getDb, oauthClients, oauthGrants } from "@/lib/db";
import {
  ACCESS_TTL_MS,
  CODE_TTL_MS,
  REFRESH_GRACE_MS,
  REFRESH_TTL_MS,
  hashSecret,
  newClientId,
  newNonce,
  newSecret,
  nextTokens,
  pkceMatches,
  type AuthorizeRequest,
  type OAuthFailure,
  type Registration,
  type Tokens,
} from "@/lib/oauth/protocol";

/**
 * MCP 서버의 OAuth(MYH-301)에서 DB 를 보는 부분: 등록한 앱(oauth_clients)과 관리자가
 * 허락한 연결(oauth_grants). 코드 · 토큰은 sha256 만 저장한다.
 */

/** 등록만 하고 허락받지 못한 앱은 하루 뒤 지운다 */
const IDLE_CLIENT_MS = 24 * 60 * 60 * 1000;
/**
 * 등록해 둘 수 있는 앱 수. 등록 창구는 누구나 부를 수 있어 한도를 둔다. 차면 허락받지 못한 것
 * 가운데 오래된 것부터 밀어낸다 - 마구 등록해도 테이블이 커지지 않고, 새 등록도 막히지 않는다
 */
const MAX_CLIENTS = 200;
/** 마지막으로 쓴 때는 5분에 한 번만 적는다 - 요청마다 쓰지 않게 */
const TOUCH_MS = 5 * 60 * 1000;

const invalidGrant = (description: string): OAuthFailure => ({ error: "invalid_grant", description });

/** 지난 것 치우기: 쓰이지 않은 채 끝난 코드, 기한이 지난 연결, 허락받지 못한 채 하루 지난 앱 */
async function sweep(now: Date) {
  const db = getDb();
  await db
    .delete(oauthGrants)
    .where(
      or(
        and(isNull(oauthGrants.refreshHash), or(isNull(oauthGrants.codeExpiresAt), lt(oauthGrants.codeExpiresAt, now))),
        lt(oauthGrants.refreshExpiresAt, now),
      ),
    );
  await db
    .delete(oauthClients)
    .where(
      and(isNull(oauthClients.approvedAt), lt(oauthClients.createdAt, new Date(now.getTime() - IDLE_CLIENT_MS))),
    );
}

/** 앱 등록. 한도가 찼는데 밀어낼 것도 없으면(모두 허락한 앱) null */
export async function registerClient(registration: Registration, now = new Date()) {
  await sweep(now);
  const db = getDb();
  const [{ n }] = await db.select({ n: count() }).from(oauthClients);
  if (n >= MAX_CLIENTS) {
    const oldest = await db
      .select({ id: oauthClients.id })
      .from(oauthClients)
      .where(isNull(oauthClients.approvedAt))
      .orderBy(asc(oauthClients.createdAt))
      .limit(n - MAX_CLIENTS + 1);
    if (oldest.length < n - MAX_CLIENTS + 1) return null;
    await db.delete(oauthClients).where(
      inArray(
        oauthClients.id,
        oldest.map((client) => client.id),
      ),
    );
  }
  const [client] = await db
    .insert(oauthClients)
    .values({ id: newClientId(), name: registration.name, redirectUris: registration.redirectUris })
    .returning();
  return client;
}

export async function findClient(id: string | null) {
  if (!id) return null;
  const [client] = await getDb().select().from(oauthClients).where(eq(oauthClients.id, id));
  return client ?? null;
}

/** 관리자가 허락했다. 인가 코드를 만들어 돌려준다(저장은 sha256) */
export async function createCode(request: AuthorizeRequest, now = new Date()) {
  await sweep(now);
  const code = newSecret("mhc");
  const db = getDb();
  await db
    .update(oauthClients)
    .set({ approvedAt: now })
    .where(and(eq(oauthClients.id, request.clientId), isNull(oauthClients.approvedAt)));
  await db
    .insert(oauthGrants)
    .values({
      clientId: request.clientId,
      scope: request.scope,
      codeHash: hashSecret(code),
      codeExpiresAt: new Date(now.getTime() + CODE_TTL_MS),
      codeChallenge: request.codeChallenge,
      redirectUri: request.redirectUri,
    });
  return code;
}

/** 저장할 값: 토큰의 sha256 과 기한 */
function stored(tokens: { accessToken: string; refreshToken: string }, now: Date) {
  return {
    accessHash: hashSecret(tokens.accessToken),
    accessExpiresAt: new Date(now.getTime() + ACCESS_TTL_MS),
    refreshHash: hashSecret(tokens.refreshToken),
    refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_MS),
  };
}

/**
 * 인가 코드를 토큰으로 바꾼다. 코드는 한 번만 쓴다 - 「코드가 아직 그대로일 때만」 바꾸는
 * 한 문장으로 해서, 같은 코드가 동시에 두 번 와도 하나만 된다
 */
export async function exchangeCode(
  input: { code: string; clientId: string; redirectUri: string | null; verifier: string },
  now = new Date(),
): Promise<Tokens | OAuthFailure> {
  const db = getDb();
  const codeHash = hashSecret(input.code);
  const [grant] = await db.select().from(oauthGrants).where(eq(oauthGrants.codeHash, codeHash));
  if (!grant || !grant.codeExpiresAt || grant.codeExpiresAt <= now) return invalidGrant("code is invalid or expired");
  if (grant.clientId !== input.clientId) return invalidGrant("code was issued to another client");
  // 새 표준(OAuth 2.1)은 여기서 돌아갈 주소를 다시 내지 않아도 된다. 냈다면 같아야 한다
  if (input.redirectUri !== null && input.redirectUri !== grant.redirectUri) {
    return invalidGrant("redirect_uri does not match the authorization request");
  }
  if (!grant.codeChallenge || !pkceMatches(input.verifier, grant.codeChallenge)) {
    return invalidGrant("code_verifier does not match");
  }
  const tokens = { accessToken: newSecret("mha"), refreshToken: newSecret("mhr") };
  const done = await db
    .update(oauthGrants)
    .set({ codeHash: null, codeExpiresAt: null, codeChallenge: null, redirectUri: null, ...stored(tokens, now) })
    .where(and(eq(oauthGrants.id, grant.id), eq(oauthGrants.codeHash, codeHash)))
    .returning({ id: oauthGrants.id });
  if (done.length === 0) return invalidGrant("code was already used");
  return { ...tokens, scope: grant.scope };
}

/**
 * 갱신 토큰으로 새 토큰 받기. 쓸 때마다 접근 · 갱신 토큰을 함께 바꾼다.
 *
 * 이미 바꿔 준 앞의 갱신 토큰이 다시 오면: 바꾼 지 1분 안이면 같은 요청이 두 번 온 것으로 보고
 * (동시에 두 요청, 답이 가다 끊겨 다시 냄) 처음 준 것과 같은 토큰을 다시 준다. 그 뒤라면 누가
 * 훔쳐 쓴 것일 수 있으니 연결을 끊는다 - 앱은 다시 허락을 받아야 한다
 */
export async function refreshTokens(
  input: { refreshToken: string; clientId: string },
  now = new Date(),
): Promise<Tokens | OAuthFailure> {
  const db = getDb();
  const hash = hashSecret(input.refreshToken);

  const [current] = await db.select().from(oauthGrants).where(eq(oauthGrants.refreshHash, hash));
  if (current) {
    if (current.clientId !== input.clientId) return invalidGrant("refresh token was issued to another client");
    if (!current.refreshExpiresAt || current.refreshExpiresAt <= now) return invalidGrant("refresh token expired");
    const nonce = newNonce();
    const tokens = nextTokens(input.refreshToken, nonce);
    const done = await db
      .update(oauthGrants)
      .set({ ...stored(tokens, now), prevRefreshHash: hash, rotatedAt: now, rotationNonce: nonce })
      .where(and(eq(oauthGrants.id, current.id), eq(oauthGrants.refreshHash, hash)))
      .returning({ id: oauthGrants.id });
    if (done.length > 0) return { ...tokens, scope: current.scope };
    // 같은 토큰으로 동시에 온 다른 요청이 먼저 바꿨다. 아래에서 그 요청과 같은 답을 준다
  }

  const [rotated] = await db.select().from(oauthGrants).where(eq(oauthGrants.prevRefreshHash, hash));
  if (!rotated || rotated.clientId !== input.clientId) return invalidGrant("refresh token is invalid");
  const since = rotated.rotatedAt ? now.getTime() - rotated.rotatedAt.getTime() : Infinity;
  if (!rotated.rotationNonce || since > REFRESH_GRACE_MS) {
    await db.delete(oauthGrants).where(eq(oauthGrants.id, rotated.id));
    console.warn(`[oauth] 이미 바꾼 갱신 토큰이 다시 왔습니다. 연결 #${rotated.id} 을 끊습니다`);
    return invalidGrant("refresh token was already used");
  }
  const again = nextTokens(input.refreshToken, rotated.rotationNonce);
  if (hashSecret(again.refreshToken) !== rotated.refreshHash || !rotated.accessExpiresAt) {
    return invalidGrant("refresh token is invalid");
  }
  const expiresIn = Math.max(0, Math.floor((rotated.accessExpiresAt.getTime() - now.getTime()) / 1000));
  return { ...again, scope: rotated.scope, expiresIn };
}

/** 이 접근 토큰으로 들어와도 되는가. 되면 마지막으로 쓴 때를 적는다 */
export async function accessGranted(token: string, now = new Date()) {
  const db = getDb();
  const [grant] = await db
    .select({ id: oauthGrants.id, lastUsedAt: oauthGrants.lastUsedAt })
    .from(oauthGrants)
    .where(and(eq(oauthGrants.accessHash, hashSecret(token)), gt(oauthGrants.accessExpiresAt, now)));
  if (!grant) return false;
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > TOUCH_MS) {
    await db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, grant.id));
  }
  return true;
}

/** 연결된 앱들(환경설정 화면). 토큰을 받은 것만, 기한이 남은 것만 */
export async function listGrants(now = new Date()) {
  return getDb()
    .select({
      id: oauthGrants.id,
      name: oauthClients.name,
      createdAt: oauthGrants.createdAt,
      lastUsedAt: oauthGrants.lastUsedAt,
    })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
    .where(and(isNotNull(oauthGrants.refreshHash), gt(oauthGrants.refreshExpiresAt, now)))
    .orderBy(oauthGrants.createdAt);
}

/** 연결 끊기. 그 앱의 토큰은 바로 못 쓴다 */
export async function revokeGrant(id: number) {
  await getDb().delete(oauthGrants).where(eq(oauthGrants.id, id));
}
