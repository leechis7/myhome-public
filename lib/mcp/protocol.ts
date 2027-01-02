/**
 * MCP 서버(MYH-301)의 프로토콜 처리. 주소 하나(`/api/mcp`)로 오는 POST 의 JSON-RPC
 * 메시지를 읽고 답을 만든다. DB · 네트워크를 보지 않는다 - 도구는 밖에서 받는다.
 *
 * 표준이 2026-07-28 개정에서 크게 바뀌어 두 방식을 한 주소에서 함께 받는다.
 *
 * - 새 방식(2026-07-28): 접속 인사가 없다. 요청마다 버전을 헤더(`MCP-Protocol-Version`)
 *   와 본문(`params._meta`)에 싣고, 헤더 `Mcp-Method` · `Mcp-Name` 이 본문과 같아야 한다.
 *   서버 소개는 `server/discover`, 모든 결과에 `resultType`
 * - 이전 방식(2025-03-26 ~ 2025-11-25): `initialize` 로 인사하고 버전을 맞춘다
 *
 * 도구만 낸다(자료 · 프롬프트 없음). 답은 늘 JSON 하나로 한다 - 스트림(SSE)과
 * 세션은 쓰지 않는다.
 */

export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";

/** 도구 목록을 다시 묻지 않아도 되는 시간. 도구는 배포할 때만 바뀐다 */
const LIST_TTL_MS = 5 * 60 * 1000;

/** 본문 크기 한도. 글 초안(20만 자)이 들어갈 만큼 */
const MAX_BODY_CHARS = 2_000_000;

const CODE = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const;

export type ToolReply = { text: string; isError?: boolean };

export type McpTool = {
  /** 영문 · 숫자 · `_` · `-` · `.` 만 */
  name: string;
  title: string;
  /** AI 가 이 글을 읽고 도구를 고른다 */
  description: string;
  inputSchema: { type: "object"; [key: string]: unknown };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
  run(args: Record<string, unknown>): Promise<ToolReply>;
};

export type McpServer = {
  info: { name: string; title?: string; version: string };
  /** AI 에게 주는 서버 안내 */
  instructions?: string;
  tools: McpTool[];
  /** 도구를 부를 때마다 한 줄. 글 내용은 넘기지 않는다 */
  log?(line: string): void;
  /** 도구를 더 불러도 되는가. false 면 도구를 돌리지 않고 오류 답을 준다 */
  allow?(): boolean;
};

type Id = string | number;
type Era = "modern" | "legacy";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** 오류 답. 요청을 읽지 못했으면 id 를 싣지 않는다 */
function failure(id: Id | undefined, code: number, message: string, status: number, data?: unknown) {
  return json(
    {
      jsonrpc: "2.0",
      ...(id === undefined ? {} : { id }),
      error: { code, message, ...(data === undefined ? {} : { data }) },
    },
    status,
  );
}

/**
 * 헤더 값 풀기. ASCII 로 못 싣는 값은 `=?base64?…?=` 로 온다(새 방식).
 * 풀 수 없으면 null
 */
export function decodeHeaderValue(value: string | null) {
  if (value === null) return null;
  const packed = value.match(/^=\?base64\?(.*)\?=$/);
  if (!packed) return value;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(packed[1])) return null;
  return Buffer.from(packed[1], "base64").toString("utf8");
}

/**
 * Origin 확인(DNS 리바인딩 방지, 표준 필수). 브라우저가 아닌 AI 도구는 Origin 을
 * 보내지 않는다. 보냈다면 이 사이트 것이어야 하고, 개발에서는 localhost 도 받는다.
 */
export function originAllowed(origin: string | null, siteUrl: string, dev = false) {
  if (!origin) return true;
  let host: string;
  try {
    const url = new URL(origin);
    if (url.origin === new URL(siteUrl).origin) return true;
    host = url.hostname;
  } catch {
    return false;
  }
  return dev && (host === "localhost" || host === "127.0.0.1" || host === "[::1]");
}

/** 막을 때의 답(403). 요청을 읽기 전이라 id 가 없다 */
export function originDenied() {
  return failure(undefined, CODE.invalidRequest, "Origin not allowed", 403);
}

/**
 * 도구 부르기 한도. 창(windowMs) 안에 max 번까지. AI 가 같은 도구를 끝없이
 * 부르는 일을 막는다. 프로세스 하나의 기억이라 다시 띄우면 비워진다.
 */
export function createLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  let calls: number[] = [];
  return () => {
    const t = now();
    calls = calls.filter((at) => t - at < windowMs);
    if (calls.length >= max) return false;
    calls.push(t);
    return true;
  };
}

function toolView(tool: McpTool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
  };
}

/** GET · DELETE. 스트림 · 세션이 없으므로 받지 않는다 */
export function methodNotAllowed() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

/** POST 하나를 처리한다 */
export async function handleMcpPost(request: Request, server: McpServer): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return failure(undefined, CODE.invalidRequest, "Request body too large", 413);
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return failure(undefined, CODE.parse, "Parse error", 400);
  }
  // 여러 메시지를 한 번에 보내는 것(배열)은 받지 않는다 - 2025-06-18 부터 표준에서 빠졌다
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    return failure(undefined, CODE.invalidRequest, "Expected a single JSON-RPC 2.0 message", 400);
  }
  // 답(result · error)은 서버가 물은 적이 없으니 올 일이 없다. 이전 방식의 약속대로 받기만 한다
  if (typeof message.method !== "string") {
    if ("result" in message || "error" in message) return new Response(null, { status: 202 });
    return failure(undefined, CODE.invalidRequest, "method is required", 400);
  }
  const method = message.method;
  // 알림(id 없음)에는 답하지 않는다. notifications/initialized 가 여기로 온다
  if (!("id" in message)) return new Response(null, { status: 202 });
  const id = message.id;
  if (typeof id !== "string" && !(typeof id === "number" && Number.isInteger(id))) {
    return failure(undefined, CODE.invalidRequest, "id must be a string or an integer", 400);
  }
  const given = message.params;
  if (given !== undefined && !isObject(given)) {
    return failure(id, CODE.invalidParams, "params must be an object", 400);
  }
  const params = given ?? {};

  // 이전 방식의 접속 인사. 아는 버전이면 그대로, 모르면 우리가 아는 가장 새 이전 버전으로 답한다
  if (method === "initialize") {
    const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    return json({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: server.info,
        ...(server.instructions ? { instructions: server.instructions } : {}),
      },
    });
  }

  const headerVersion = request.headers.get("mcp-protocol-version")?.trim() || null;
  const meta = isObject(params._meta) ? params._meta : {};
  const metaVersion = typeof meta[META_VERSION] === "string" ? meta[META_VERSION] : null;
  // 본문에 버전을 실었거나, 헤더의 버전이 이전 방식 것이 아니면 새 방식으로 본다
  const era: Era =
    metaVersion !== null || (headerVersion !== null && !LEGACY_VERSIONS.includes(headerVersion))
      ? "modern"
      : "legacy";

  if (era === "modern") {
    if (!headerVersion) {
      return failure(id, CODE.headerMismatch, "MCP-Protocol-Version header is required", 400);
    }
    if (headerVersion !== MODERN_VERSION) {
      return failure(id, CODE.unsupportedVersion, "Unsupported protocol version", 400, {
        supported: SUPPORTED_VERSIONS,
        requested: headerVersion,
      });
    }
    if (!metaVersion) {
      return failure(id, CODE.invalidParams, `params._meta["${META_VERSION}"] is required`, 400);
    }
    if (metaVersion !== headerVersion) {
      return failure(id, CODE.headerMismatch, "MCP-Protocol-Version header does not match the request body", 400);
    }
    if (request.headers.get("mcp-method") !== method) {
      return failure(id, CODE.headerMismatch, "Mcp-Method header is missing or does not match the request body", 400);
    }
    if (!isObject(meta[META_CAPABILITIES])) {
      return failure(id, CODE.invalidParams, `params._meta["${META_CAPABILITIES}"] is required`, 400);
    }
  }

  /** 결과 답. 새 방식은 결과마다 resultType 과 서버 소개를 싣는다 */
  const ok = (result: Record<string, unknown>) =>
    json({
      jsonrpc: "2.0",
      id,
      result:
        era === "modern"
          ? { resultType: "complete", ...result, _meta: { [META_SERVER]: server.info } }
          : result,
    });
  /** 요청은 읽었으나 들어줄 수 없을 때. 이전 방식은 이런 오류도 200 으로 답한다 */
  const refuse = (code: number, text: string, status: number) =>
    failure(id, code, text, era === "modern" ? status : 200);
  const cache = era === "modern" ? { ttlMs: LIST_TTL_MS, cacheScope: "private" } : {};

  if (method === "server/discover" && era === "modern") {
    return ok({
      supportedVersions: SUPPORTED_VERSIONS,
      capabilities: { tools: {} },
      ...(server.instructions ? { instructions: server.instructions } : {}),
      ...cache,
    });
  }
  // 살아 있나. 새 방식에서는 빠졌다
  if (method === "ping" && era === "legacy") return ok({});
  if (method === "tools/list") return ok({ tools: server.tools.map(toolView), ...cache });
  if (method === "tools/call") {
    const name = params.name;
    if (typeof name !== "string" || !name) return refuse(CODE.invalidParams, "params.name is required", 400);
    if (era === "modern" && decodeHeaderValue(request.headers.get("mcp-name")) !== name) {
      return failure(id, CODE.headerMismatch, "Mcp-Name header is missing or does not match the request body", 400);
    }
    const tool = server.tools.find((t) => t.name === name);
    if (!tool) return refuse(CODE.invalidParams, `Unknown tool: ${name}`, 400);
    if (params.arguments !== undefined && !isObject(params.arguments)) {
      return refuse(CODE.invalidParams, "params.arguments must be an object", 400);
    }
    server.log?.(`tools/call ${name}`);
    // 도구 안에서 난 일은 프로토콜 오류가 아니라 isError 결과로 알린다 - AI 가 읽고 고쳐 부른다
    let reply: ToolReply;
    if (server.allow && !server.allow()) {
      reply = { text: "도구를 너무 자주 불렀습니다. 잠시 뒤 다시 시도하세요.", isError: true };
    } else {
      try {
        reply = await tool.run(params.arguments ?? {});
      } catch (error) {
        console.error(`[mcp] ${name} 실패`, error);
        reply = { text: "서버에서 오류가 났습니다.", isError: true };
      }
    }
    return ok({ content: [{ type: "text", text: reply.text }], isError: reply.isError === true });
  }
  return refuse(CODE.methodNotFound, `Method not found: ${method}`, 404);
}
