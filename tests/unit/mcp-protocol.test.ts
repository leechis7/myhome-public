import { describe, expect, it, vi } from "vitest";
import {
  LEGACY_VERSIONS,
  MODERN_VERSION,
  SUPPORTED_VERSIONS,
  createLimiter,
  decodeHeaderValue,
  handleMcpPost,
  methodNotAllowed,
  originAllowed,
  type McpServer,
  type McpTool,
} from "@/lib/mcp/protocol";

/**
 * MCP 프로토콜 처리(MYH-301). 새 방식(2026-07-28)과 이전 방식(initialize)을 한 주소에서
 * 함께 받는지, 표준이 정한 오류 번호 · 상태로 답하는지 본다. 도구는 가짜를 쓴다.
 */

const echo: McpTool = {
  name: "echo",
  title: "따라 하기",
  description: "받은 글을 그대로 돌려준다",
  inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async (args) => ({ text: String(args.text) }),
};

const broken: McpTool = {
  ...echo,
  name: "broken",
  run: async () => {
    throw new Error("DB 가 죽었다");
  },
};

const refuses: McpTool = {
  ...echo,
  name: "refuses",
  run: async () => ({ text: "입력이 맞지 않습니다", isError: true }),
};

function server(over: Partial<McpServer> = {}): McpServer {
  return {
    info: { name: "myhome", version: "1.2.3" },
    instructions: "안내",
    tools: [echo, broken, refuses],
    ...over,
  };
}

const META = {
  "io.modelcontextprotocol/protocolVersion": MODERN_VERSION,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" },
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://example.test/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** 새 방식 요청. 헤더를 본문과 같게 채운다 */
function modern(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const name: Record<string, string> = typeof params.name === "string" ? { "mcp-name": params.name } : {};
  return post(
    { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } },
    { "mcp-protocol-version": MODERN_VERSION, "mcp-method": method, ...name, ...headers },
  );
}

/** 이전 방식 요청. 버전 헤더는 있을 수도 없을 수도 있다 */
function legacy(method: string, params?: Record<string, unknown>, headers: Record<string, string> = {}) {
  return post({ jsonrpc: "2.0", id: "a", method, ...(params ? { params } : {}) }, headers);
}

type Reply = {
  jsonrpc: string;
  id?: string | number;
  /** 결과는 메서드마다 꼴이 달라 시험에서 풀어 본다 */
  result: Record<string, unknown> & {
    tools: McpTool[];
    content: { type: string; text: string }[];
    isError: boolean;
    protocolVersion: string;
    resultType: string;
    ttlMs: number;
    cacheScope: string;
  };
  error: { code: number; message: string; data?: unknown };
};

async function read(response: Response) {
  return { status: response.status, body: (await response.json()) as Reply };
}

describe("이전 방식(initialize)", () => {
  it("아는 버전은 그대로 답하고 도구 기능과 서버 소개를 준다", async () => {
    const { status, body } = await read(
      await handleMcpPost(
        legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "1" } }),
        server(),
      ),
    );
    expect(status).toBe(200);
    expect(body).toEqual({
      jsonrpc: "2.0",
      id: "a",
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "myhome", version: "1.2.3" },
        instructions: "안내",
      },
    });
  });

  it("모르는 버전이면 우리가 아는 가장 새 이전 버전으로 답한다", async () => {
    const { body } = await read(await handleMcpPost(legacy("initialize", { protocolVersion: "2024-11-05" }), server()));
    expect(body.result.protocolVersion).toBe(LEGACY_VERSIONS[0]);
  });

  it("알림에는 본문 없이 202 로 답한다", async () => {
    const response = await handleMcpPost(post({ jsonrpc: "2.0", method: "notifications/initialized" }), server());
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });

  it("ping · 도구 목록 · 도구 부르기", async () => {
    expect((await read(await handleMcpPost(legacy("ping"), server()))).body.result).toEqual({});

    const list = await read(await handleMcpPost(legacy("tools/list", {}, { "mcp-protocol-version": "2025-11-25" }), server()));
    expect(list.body.result.tools.map((t: McpTool) => t.name)).toEqual(["echo", "broken", "refuses"]);
    expect(list.body.result.tools[0]).toEqual({
      name: "echo",
      title: "따라 하기",
      description: "받은 글을 그대로 돌려준다",
      inputSchema: echo.inputSchema,
      annotations: echo.annotations,
    });
    // 새 방식에만 있는 것은 싣지 않는다
    expect(list.body.result).not.toHaveProperty("resultType");
    expect(list.body.result).not.toHaveProperty("ttlMs");

    const call = await read(await handleMcpPost(legacy("tools/call", { name: "echo", arguments: { text: "안녕" } }), server()));
    expect(call.body.result).toEqual({ content: [{ type: "text", text: "안녕" }], isError: false });
  });

  it("없는 메서드 · 없는 도구는 200 에 JSON-RPC 오류로 답한다", async () => {
    const method = await read(await handleMcpPost(legacy("resources/list"), server()));
    expect(method.status).toBe(200);
    expect(method.body.error.code).toBe(-32601);

    const tool = await read(await handleMcpPost(legacy("tools/call", { name: "nope" }), server()));
    expect(tool.status).toBe(200);
    expect(tool.body.error).toEqual({ code: -32602, message: "Unknown tool: nope" });
  });

  it("server/discover 는 새 방식에만 있다", async () => {
    expect((await read(await handleMcpPost(legacy("server/discover"), server()))).body.error.code).toBe(-32601);
  });
});

describe("새 방식(2026-07-28)", () => {
  it("server/discover 로 버전 · 기능 · 안내 · 캐시 힌트를 준다", async () => {
    const { status, body } = await read(await handleMcpPost(modern("server/discover"), server()));
    expect(status).toBe(200);
    expect(body.result).toEqual({
      resultType: "complete",
      supportedVersions: SUPPORTED_VERSIONS,
      capabilities: { tools: {} },
      instructions: "안내",
      ttlMs: 300_000,
      cacheScope: "private",
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "myhome", version: "1.2.3" } },
    });
  });

  it("도구 목록에 resultType 과 캐시 힌트가 붙는다", async () => {
    const { body } = await read(await handleMcpPost(modern("tools/list"), server()));
    expect(body.result.resultType).toBe("complete");
    expect(body.result.ttlMs).toBe(300_000);
    expect(body.result.cacheScope).toBe("private");
    expect(body.result.tools).toHaveLength(3);
  });

  it("도구를 부르면 결과를 준다", async () => {
    const { status, body } = await read(
      await handleMcpPost(modern("tools/call", { name: "echo", arguments: { text: "hi" } }), server()),
    );
    expect(status).toBe(200);
    expect(body.result.resultType).toBe("complete");
    expect(body.result.content).toEqual([{ type: "text", text: "hi" }]);
    expect(body.result.isError).toBe(false);
  });

  it("버전 헤더가 없으면 400 · -32020", async () => {
    const request = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META } },
      { "mcp-method": "tools/list" },
    );
    const { status, body } = await read(await handleMcpPost(request, server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32020);
    expect(body.id).toBe(1);
  });

  it("모르는 버전이면 400 · -32022 와 함께 지원하는 버전을 알려 준다", async () => {
    const request = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2027-01-01" } } },
      { "mcp-protocol-version": "2027-01-01", "mcp-method": "tools/list" },
    );
    const { status, body } = await read(await handleMcpPost(request, server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32022);
    expect(body.error.data).toEqual({ supported: SUPPORTED_VERSIONS, requested: "2027-01-01" });
  });

  it("본문에 버전이 없으면 400 · -32602", async () => {
    const request = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      { "mcp-protocol-version": MODERN_VERSION, "mcp-method": "tools/list" },
    );
    const { status, body } = await read(await handleMcpPost(request, server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32602);
  });

  it("헤더와 본문의 버전이 다르면 400 · -32020", async () => {
    const request = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2025-11-25" } } },
      { "mcp-protocol-version": MODERN_VERSION, "mcp-method": "tools/list" },
    );
    const { status, body } = await read(await handleMcpPost(request, server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32020);
  });

  it("Mcp-Method 헤더가 없거나 다르면 400 · -32020", async () => {
    for (const headers of [{ "mcp-method": "" }, { "mcp-method": "tools/call" }]) {
      const { status, body } = await read(await handleMcpPost(modern("tools/list", {}, headers), server()));
      expect(status).toBe(400);
      expect(body.error.code).toBe(-32020);
    }
  });

  it("클라이언트 기능을 싣지 않으면 400 · -32602", async () => {
    const request = post(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN_VERSION } } },
      { "mcp-protocol-version": MODERN_VERSION, "mcp-method": "tools/list" },
    );
    const { status, body } = await read(await handleMcpPost(request, server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32602);
  });

  it("Mcp-Name 헤더가 없거나 다르면 400 · -32020, base64 로 실은 이름은 풀어서 견준다", async () => {
    const call = { name: "echo", arguments: { text: "x" } };
    const missing = await read(await handleMcpPost(modern("tools/call", call, { "mcp-name": "" }), server()));
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe(-32020);

    const wrong = await read(await handleMcpPost(modern("tools/call", call, { "mcp-name": "other" }), server()));
    expect(wrong.body.error.code).toBe(-32020);

    const packed = `=?base64?${Buffer.from("echo").toString("base64")}?=`;
    const ok = await read(await handleMcpPost(modern("tools/call", call, { "mcp-name": packed }), server()));
    expect(ok.status).toBe(200);
    expect(ok.body.result.content[0].text).toBe("x");
  });

  it("없는 메서드는 404 · -32601, 없는 도구는 400 · -32602", async () => {
    const method = await read(await handleMcpPost(modern("resources/list"), server()));
    expect(method.status).toBe(404);
    expect(method.body.error.code).toBe(-32601);

    const tool = await read(await handleMcpPost(modern("tools/call", { name: "nope" }), server()));
    expect(tool.status).toBe(400);
    expect(tool.body.error.code).toBe(-32602);
  });

  it("빠진 ping 은 없는 메서드다", async () => {
    expect((await read(await handleMcpPost(modern("ping"), server()))).status).toBe(404);
  });
});

describe("도구 안에서 난 일", () => {
  it("도구가 거절하면 isError 결과로 알린다(프로토콜 오류가 아니다)", async () => {
    const { status, body } = await read(await handleMcpPost(modern("tools/call", { name: "refuses" }), server()));
    expect(status).toBe(200);
    expect(body.result).toMatchObject({ isError: true, content: [{ type: "text", text: "입력이 맞지 않습니다" }] });
  });

  it("도구가 던지면 까닭을 밖에 내지 않고 isError 로 답한다", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, body } = await read(await handleMcpPost(modern("tools/call", { name: "broken" }), server()));
    quiet.mockRestore();
    expect(status).toBe(200);
    expect(body.result.isError).toBe(true);
    expect(JSON.stringify(body)).not.toContain("DB 가 죽었다");
  });

  it("부른 도구 이름을 기록에 넘기고, 한도를 넘으면 돌리지 않는다", async () => {
    const lines: string[] = [];
    const run = vi.fn(async () => ({ text: "ok" }));
    const s = server({ tools: [{ ...echo, run }], log: (line) => lines.push(line), allow: () => false });
    const { body } = await read(await handleMcpPost(modern("tools/call", { name: "echo", arguments: { text: "비밀" } }), s));
    expect(lines).toEqual(["tools/call echo"]);
    expect(run).not.toHaveBeenCalled();
    expect(body.result.isError).toBe(true);
  });

  it("arguments 가 객체가 아니면 -32602", async () => {
    const { body } = await read(await handleMcpPost(modern("tools/call", { name: "echo", arguments: "x" }), server()));
    expect(body.error.code).toBe(-32602);
  });
});

describe("읽을 수 없는 요청", () => {
  it("JSON 이 아니면 400 · -32700, id 는 싣지 않는다", async () => {
    const { status, body } = await read(await handleMcpPost(post("{"), server()));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32700);
    expect(body).not.toHaveProperty("id");
  });

  it("배열(여러 메시지) · jsonrpc 가 없는 것 · id 가 null 인 것은 400 · -32600", async () => {
    for (const body of [
      [{ jsonrpc: "2.0", id: 1, method: "ping" }],
      { id: 1, method: "ping" },
      { jsonrpc: "2.0", id: null, method: "ping" },
      { jsonrpc: "2.0", id: 1 },
    ]) {
      const got = await read(await handleMcpPost(post(body), server()));
      expect(got.status).toBe(400);
      expect(got.body.error.code).toBe(-32600);
    }
  });

  it("params 가 객체가 아니면 -32602", async () => {
    const got = await read(await handleMcpPost(post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: [] }), server()));
    expect(got.body.error.code).toBe(-32602);
  });

  it("GET · DELETE 는 405", () => {
    const response = methodNotAllowed();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});

describe("Origin 확인", () => {
  const SITE = "https://example.test";

  it("Origin 이 없으면(브라우저가 아닌 도구) 받는다", () => {
    expect(originAllowed(null, SITE)).toBe(true);
  });

  it("이 사이트의 Origin 만 받는다", () => {
    expect(originAllowed("https://example.test", SITE)).toBe(true);
    expect(originAllowed("https://evil.test", SITE)).toBe(false);
    expect(originAllowed("http://example.test", SITE)).toBe(false);
    expect(originAllowed("null", SITE)).toBe(false);
  });

  it("개발에서는 localhost 도 받는다", () => {
    expect(originAllowed("http://localhost:6274", SITE, true)).toBe(true);
    expect(originAllowed("http://localhost:6274", SITE, false)).toBe(false);
    expect(originAllowed("https://evil.test", SITE, true)).toBe(false);
  });
});

describe("헤더 값 풀기", () => {
  it("그대로인 값 · base64 로 싼 값 · 풀 수 없는 값", () => {
    expect(decodeHeaderValue(null)).toBeNull();
    expect(decodeHeaderValue("add_todo")).toBe("add_todo");
    expect(decodeHeaderValue(`=?base64?${Buffer.from("할 일").toString("base64")}?=`)).toBe("할 일");
    expect(decodeHeaderValue("=?base64?***?=")).toBeNull();
  });
});

describe("도구 부르기 한도", () => {
  it("창 안에서 max 번까지만 받고, 시간이 지나면 다시 받는다", () => {
    let now = 0;
    const allow = createLimiter(2, 1000, () => now);
    expect(allow()).toBe(true);
    expect(allow()).toBe(true);
    expect(allow()).toBe(false);
    now = 1000;
    expect(allow()).toBe(true);
  });
});
