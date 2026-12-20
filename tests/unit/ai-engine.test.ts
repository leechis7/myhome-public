import { afterEach, describe, expect, it, vi } from "vitest";
import { aiAccess, askAi, chatAi } from "@/lib/ai";
import {
  modelOf,
  moveEngine,
  putFirst,
  readEngines,
  readListenEngines,
  readTaskEngines,
  writeEngines,
  writeTaskEngines,
} from "@/lib/ai/engines";
import { costOf, formatUsd } from "@/lib/ai/prices";
import { keywordsOf, wavSeconds } from "@/lib/ai/openai";
import { listenClip } from "@/lib/ai/listen";
import { encodeWav } from "@/lib/ai/wav";

/** AI 엔진 고르기 - 오픈클로가 먼저, 안 되면 Gemini(MYH-246) */
afterEach(() => vi.unstubAllGlobals());

const OPENCLAW = {
  engine: "openclaw" as const,
  url: "http://host.docker.internal:18789/",
  token: "t",
  agent: "homepage",
};
const GEMINI = { engine: "gemini" as const, key: "k" };

function openclawReply(content: string, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
}
function geminiReply(text: string) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
  });
}

describe("AI 엔진(MYH-246)", () => {
  it("쓸 것이 없으면 null, 문자열은 Gemini 키", () => {
    expect(aiAccess(null)).toBeNull();
    expect(aiAccess([])).toBeNull();
    expect(aiAccess("k")).toEqual([GEMINI]);
  });

  it("오픈클로에 에이전트로 묻는다", async () => {
    const fetch = vi.fn().mockResolvedValue(openclawReply("답"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [OPENCLAW, GEMINI], { timeoutMs: 1000 })).toBe("답");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("http://host.docker.internal:18789/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer t");
    expect(JSON.parse(init.body).model).toBe("openclaw/homepage");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("JSON 을 원하면 답에서 { … } 만 떼어 낸다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openclawReply('네, 여기 있습니다:\n{"kind":"todo"}\n끝')));
    const out = await askAi("물음", [OPENCLAW], {
      timeoutMs: 1000,
      schema: { type: "OBJECT", properties: { kind: { type: "STRING", enum: ["todo", "memo"] } } },
    });
    expect(JSON.parse(out)).toEqual({ kind: "todo" });
  });

  it("오픈클로가 안 되면 Gemini 로", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(openclawReply("", 502))
      .mockResolvedValueOnce(geminiReply("제미나이 답"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [OPENCLAW, GEMINI], { timeoutMs: 1000 })).toBe("제미나이 답");
    expect(String(fetch.mock.calls[1][0])).toContain("generativelanguage.googleapis.com");
  });

  it("오픈클로뿐인데 안 되면 던진다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openclawReply("", 429)));
    await expect(askAi("물음", [OPENCLAW], { timeoutMs: 1000 })).rejects.toThrow(
      "quota",
    );
  });

  it("Gemini 를 앞에 두면 Gemini 먼저", async () => {
    const fetch = vi.fn().mockResolvedValue(geminiReply("제미나이"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [GEMINI, OPENCLAW], { timeoutMs: 1000 })).toBe("제미나이");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("차례 · 사용 글을 읽고 쓴다", () => {
    expect(readEngines(null)).toEqual([
      { engine: "openclaw", on: true },
      { engine: "gemini", on: true },
      { engine: "claude", on: true },
      { engine: "openai", on: true },
    ]);
    // 예전에 저장한 글(엔진 둘)에는 Claude · OpenAI 가 맨 뒤에 붙는다(MYH-289)
    const list = readEngines("gemini,-openclaw");
    expect(writeEngines(list)).toBe("gemini,-openclaw,claude,openai");
    expect(writeEngines(moveEngine(list, "openclaw", "up"))).toBe("-openclaw,gemini,claude,openai");
    expect(readEngines("모름,gemini")).toEqual([
      { engine: "gemini", on: true },
      { engine: "openclaw", on: true },
      { engine: "claude", on: true },
      { engine: "openai", on: true },
    ]);
  });
});

describe("AI 대화(MYH-248)", () => {
  const talk = [
    { role: "user" as const, content: "안녕" },
    { role: "assistant" as const, content: "반가워요" },
    { role: "user" as const, content: "오늘 뭐 해?" },
  ];

  it("오픈클로에 대화를 통째로 넘긴다", async () => {
    const fetch = vi.fn().mockResolvedValue(openclawReply(" 답 "));
    vi.stubGlobal("fetch", fetch);
    expect(await chatAi(talk, [OPENCLAW, GEMINI], { timeoutMs: 1000 })).toEqual({
      text: "답",
      engine: "openclaw",
    });
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages).toEqual(talk);
  });

  it("오픈클로가 안 되거나 빈 답이면 Gemini 로, assistant 는 model 로", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(openclawReply("", 200))
      .mockResolvedValueOnce(geminiReply("제미니"));
    vi.stubGlobal("fetch", fetch);
    expect(await chatAi(talk, [OPENCLAW, GEMINI], { timeoutMs: 1000 })).toEqual({
      text: "제미니",
      engine: "gemini",
    });
    const body = JSON.parse(fetch.mock.calls[1][1].body);
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
  });

  it("다 안 되면 던진다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openclawReply("", 500)));
    await expect(chatAi(talk, [OPENCLAW], { timeoutMs: 1000 })).rejects.toThrow();
  });

  it("그림을 오픈클로엔 image_url, Gemini 엔 inline_data 로 붙인다 (MYH-248)", async () => {
    const withPic = [{ role: "user" as const, content: "이건 뭐야?", images: [{ type: "image/png", data: "QUJD" }] }];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(openclawReply("", 500))
      .mockResolvedValueOnce(geminiReply("고양이"));
    vi.stubGlobal("fetch", fetch);
    await chatAi(withPic, [OPENCLAW, GEMINI], { timeoutMs: 1000 });
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[0].content).toEqual([
      { type: "text", text: "이건 뭐야?" },
      { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body).contents[0].parts).toEqual([
      { text: "이건 뭐야?" },
      { inline_data: { mime_type: "image/png", data: "QUJD" } },
    ]);
  });
});

const CLAUDE = { engine: "claude" as const, key: "sk-ant-x", model: "claude-haiku-5-5" };

function claudeReply(text: string, status = 200) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }),
    { status },
  );
}

describe("Claude 엔진(MYH-289)", () => {
  it("Messages API 로 묻는다", async () => {
    const fetch = vi.fn().mockResolvedValue(claudeReply("답"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [CLAUDE], { timeoutMs: 1000, temperature: 0.2 })).toBe("답");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers["x-api-key"]).toBe("sk-ant-x");
    expect(init.headers["anthropic-version"]).toBe("2026-10-21");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.temperature).toBe(0.2);
    expect(body.messages).toEqual([{ role: "user", content: "물음" }]);
  });

  it("JSON 꼴을 글로 일러 주고 답에서 { … } 만 뗀다", async () => {
    const fetch = vi.fn().mockResolvedValue(claudeReply('네:\n{"kind":"todo"}'));
    vi.stubGlobal("fetch", fetch);
    const schema = { type: "OBJECT", properties: { kind: { type: "STRING", enum: ["todo", "memo"] } } };
    expect(await askAi("물음", [CLAUDE], { timeoutMs: 1000, schema })).toBe('{"kind":"todo"}');
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[0].content).toContain("todo | memo");
  });

  it("한도(429)면 다음 엔진으로", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429 }))
      .mockResolvedValueOnce(geminiReply("제미나이"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [CLAUDE, GEMINI], { timeoutMs: 1000 })).toBe("제미나이");
  });

  it("대화의 그림은 image 블록으로", async () => {
    const fetch = vi.fn().mockResolvedValue(claudeReply("고양이"));
    vi.stubGlobal("fetch", fetch);
    const talk = [{ role: "user" as const, content: "뭐야?", images: [{ type: "image/png", data: "AAA" }] }];
    expect(await chatAi(talk, [CLAUDE], { timeoutMs: 1000, system: "짧게" })).toEqual({
      text: "고양이",
      engine: "claude",
    });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.system).toBe("짧게");
    expect(body.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAA" },
    });
  });
});

describe("받아쓰기 엔진 · 일마다 엔진 · 모델(MYH-289)", () => {
  it("받아쓰기 차례", () => {
    expect(readListenEngines(null)).toEqual([
      { engine: "gemini", on: true },
      { engine: "openai", on: true },
    ]);
    expect(writeEngines(readListenEngines("openai,-gemini,claude"))).toBe("openai,-gemini");
  });

  it("일마다 엔진을 읽고 쓰고, 고른 엔진을 맨 앞으로", () => {
    const map = readTaskEngines("polish:claude,meeting:gemini,모름:claude,todo:없음");
    expect(map).toEqual({ polish: "claude", meeting: "gemini" });
    expect(writeTaskEngines(map)).toBe("meeting:gemini,polish:claude");
    const list = [{ engine: "openclaw" }, { engine: "gemini" }, { engine: "claude" }];
    expect(putFirst(list, "claude").map((a) => a.engine)).toEqual(["claude", "openclaw", "gemini"]);
    expect(putFirst(list, undefined)).toBe(list);
    expect(putFirst(list, "openai")).toBe(list);
  });

  it("모델 - 비었거나 꼴이 틀리면 처음 값", () => {
    expect(modelOf("claudeModel", null)).toBe("claude-haiku-5-5");
    expect(modelOf("claudeModel", "claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(modelOf("claudeModel", "a b")).toBe("claude-haiku-5-5");
    expect(modelOf("geminiModel", "")).toBe("");
    expect(modelOf("openaiListenModel", undefined)).toBe("gpt-transcribe");
  });
});

describe("어림 비용(MYH-289)", () => {
  it("Claude 는 토큰, OpenAI 는 분, Gemini · 오픈클로는 0", () => {
    expect(costOf({ engine: "claude", model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(3);
    // Haiku 는 한 번에 10만 토큰이 넘으면 비싸진다
    expect(costOf({ engine: "claude", model: "claude-haiku-5-5", inputTokens: 200_000 })).toBeCloseTo(0.1);
    expect(costOf({ engine: "openai", model: "gpt-transcribe", seconds: 3600 })).toBeCloseTo(0.27);
    expect(costOf({ engine: "openai", model: "gpt-6.2-sol", inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(3);
    expect(costOf({ engine: "gemini", model: "gemini-flash-latest", inputTokens: 1e6 })).toBe(0);
    expect(costOf({ engine: "claude", model: "모름", inputTokens: 1e6 })).toBe(0);
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.0004)).toBe("$0.001 미만");
    expect(formatUsd(0.27)).toBe("$0.270");
    expect(formatUsd(12.345)).toBe("$12.35");
  });
});

describe("OpenAI 받아쓰기(MYH-289)", () => {
  const wav = Buffer.from(encodeWav(new Float32Array(16_000 * 2), 16_000) as ArrayBuffer);

  it("용어집 → keywords", () => {
    expect(keywordsOf("홍길동(사람), OSS-PI\n- NMS\n<태그>\n홍길동")).toEqual(["홍길동", "OSS-PI", "NMS", "태그"]);
  });

  it("WAV 머리에서 길이", () => {
    expect(wavSeconds(wav)).toBeCloseTo(2);
    expect(wavSeconds(Buffer.from("not wav"))).toBe(0);
  });

  it("Gemini 가 실패하면 OpenAI 로 받아쓴다", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: " 안녕하세요 " }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const text = await listenClip(
      { type: "audio/wav", bytes: wav },
      [
        { engine: "gemini", key: "k", models: ["gemini-flash-latest"] },
        { engine: "openai", key: "sk-x", model: "gpt-transcribe" },
      ],
      { glossary: "홍길동", before: "앞 말" },
    );
    expect(text).toBe("안녕하세요");
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.getAll("keywords[]")).toEqual(["홍길동"]);
    expect(String(form.get("prompt"))).toContain("앞 말");
  });

  it("언어 칸을 안 받으면(400) 빼고 다시 보낸다", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: "됐다" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const text = await listenClip({ type: "audio/wav", bytes: wav }, [
      { engine: "openai", key: "sk-x", model: "gpt-transcribe" },
    ]);
    expect(text).toBe("됐다");
    expect((fetch.mock.calls[1][1].body as FormData).has("languages[]")).toBe(false);
  });
});

describe("OpenAI 글 엔진(MYH-289)", () => {
  const OPENAI = { engine: "openai" as const, key: "sk-x", model: "gpt-6-luna" };
  const reply = (content: string) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), {
      status: 200,
    });

  it("Chat Completions 로 묻는다", async () => {
    const fetch = vi.fn().mockResolvedValue(reply("답"));
    vi.stubGlobal("fetch", fetch);
    expect(await askAi("물음", [OPENAI], { timeoutMs: 1000, temperature: 0.2 })).toBe("답");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer sk-x");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: "gpt-6-luna", temperature: 0.2, max_completion_tokens: 16_000 });
    expect(body.messages).toEqual([{ role: "user", content: "물음" }]);
  });

  it("temperature 를 안 받으면(400) 빼고 다시", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "temperature" } }), { status: 400 }))
      .mockResolvedValueOnce(reply("됐다"));
    vi.stubGlobal("fetch", fetch);
    expect(await chatAi([{ role: "user", content: "안녕" }], [OPENAI], { timeoutMs: 1000, system: "짧게" })).toEqual({
      text: "됐다",
      engine: "openai",
    });
    const body = JSON.parse(fetch.mock.calls[1][1].body);
    expect(body).not.toHaveProperty("temperature");
    expect(body.messages[0]).toEqual({ role: "system", content: "짧게" });
  });
});
