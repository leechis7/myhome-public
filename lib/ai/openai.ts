import { GeminiError } from "@/lib/ai/gemini";
import type { Usage } from "@/lib/ai/prices";
import type { OpenAiModel } from "@/lib/ai/model-catalog";
import { errorOf } from "@/lib/ai/claude";
import { toOpenAi, type ChatTurn } from "@/lib/ai/openclaw";

/**
 * OpenAI(MYH-289). 글은 /v1/chat/completions, 받아쓰기는 아래 transcribeOpenAi.
 *
 * 받아쓰기: /v1/audio/transcriptions 에 소리 파일을 올리고 글을 받는다.
 * 한 번에 25MB 까지 - 우리 녹음(16kHz WAV)으로 13분쯤이다. 회의 전체를 다시 받아쓸 때는
 * 9분씩 나눠 보내니 넘지 않는다. 용어집은 keywords 로 넘긴다(gpt-transcribe).
 *
 * 키는 서버에서만 쓰고 브라우저로 보내지 않는다.
 */

export type OpenAiAccess = { key: string; model: string };

const API = "https://api.openai.com/v1";
export const OPENAI_MAX_BYTES = 25 * 1024 * 1024;

const EXT: Record<string, string> = {
  "audio/wav": "wav",
  "audio/mp3": "mp3",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/flac": "flac",
};

/**
 * 용어집 → keywords. 줄 · 쉼표로 나누고, OpenAI 가 막는 글자(< > 줄바꿈)는 뺀다.
 * 「홍길동(사람)」 처럼 설명을 붙였으면 괄호 앞만
 */
export function keywordsOf(glossary: string, max = 100) {
  const out: string[] = [];
  for (const raw of glossary.split(/[\n,，、]/)) {
    const word = raw.replace(/[<>\r]/g, "").replace(/\s*[(（].*$/, "").replace(/^[-*•]\s*/, "").trim();
    if (word && word.length <= 60 && !out.includes(word)) out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

/** 16비트 WAV 머리에서 소리 길이(초). WAV 가 아니면 0 */
export function wavSeconds(bytes: Buffer) {
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF") return 0;
  const byteRate = bytes.readUInt32LE(28);
  return byteRate > 0 ? (bytes.length - 44) / byteRate : 0;
}

export async function transcribeOpenAi(
  bytes: Buffer,
  type: string,
  { key, model }: OpenAiAccess,
  {
    prompt = "",
    keywords = [],
    timeoutMs,
    seconds,
    onUsage,
  }: { prompt?: string; keywords?: string[]; timeoutMs: number; seconds?: number; onUsage?: (u: Usage) => void },
) {
  if (bytes.length > OPENAI_MAX_BYTES) throw new GeminiError("error");
  const send = async (hint: boolean) => {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type }), `audio.${EXT[type] ?? "wav"}`);
    form.append("model", model);
    form.append("response_format", "json");
    form.append("temperature", "0");
    if (prompt) form.append("prompt", prompt);
    // 한국어로 듣게. 모델마다 칸 이름이 다르고, 안 받으면(400) 빼고 다시 보낸다
    if (hint) form.append(model === "gpt-transcribe" ? "languages[]" : "language", "ko");
    if (hint && model === "gpt-transcribe") for (const k of keywords) form.append("keywords[]", k);
    return fetch(`${API}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  };
  let res = await send(true);
  if (res.status === 400) res = await send(false);
  if (!res.ok) {
    console.warn(`[ai] OpenAI 받아쓰기 ${res.status}: ${await errorOf(res)}`);
    throw new GeminiError(res.status === 429 ? "quota" : "error");
  }
  const body = (await res.json()) as {
    text?: string;
    usage?: { type?: string; seconds?: number; input_tokens?: number; output_tokens?: number };
  };
  const u = body.usage;
  onUsage?.({
    engine: "openai",
    model,
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    seconds: u?.type === "duration" && u.seconds ? u.seconds : (seconds ?? wavSeconds(bytes)),
  });
  return (body.text ?? "").trim();
}

/**
 * 대화를 통째로 넘기고 다음 답을 받는다(글 엔진). 새 모델 가운데 temperature 를 받지 않는
 * 것이 있을 수 있어, 400 이면 temperature 없이 한 번 더 보낸다
 */
export async function chatOpenAi(
  messages: ChatTurn[],
  { key, model }: OpenAiAccess,
  {
    timeoutMs,
    temperature = 0.3,
    system,
    onUsage,
  }: { timeoutMs: number; temperature?: number; system?: string; onUsage?: (u: Usage) => void },
) {
  const turns = [...(system ? [{ role: "system", content: system }] : []), ...messages.map(toOpenAi)];
  const signal = AbortSignal.timeout(timeoutMs);
  const send = (withTemperature: boolean) =>
    fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: turns,
        max_completion_tokens: 16_000,
        ...(withTemperature ? { temperature } : {}),
      }),
      signal,
      cache: "no-store",
    });
  let res = await send(true);
  if (res.status === 400) {
    console.warn(`[ai] OpenAI 400(temperature 빼고 다시): ${await errorOf(res)}`);
    res = await send(false);
  }
  if (!res.ok) {
    console.warn(`[ai] OpenAI ${res.status}: ${await errorOf(res)}`);
    throw new GeminiError(res.status === 429 ? "quota" : "error");
  }
  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  onUsage?.({
    engine: "openai",
    model,
    inputTokens: body.usage?.prompt_tokens ?? 0,
    outputTokens: body.usage?.completion_tokens ?? 0,
  });
  return body.choices?.[0]?.message?.content ?? "";
}

/** 키가 되는지(MYH-289). 모델 목록만 받는다 - 돈이 들지 않는다 */
export async function testOpenAiKey(key: string) {
  const res = await fetch(`${API}/models`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) return { ok: false as const, status: res.status, message: await errorOf(res) };
  const body = (await res.json()) as { data?: { id: string }[] };
  return { ok: true as const, models: (body.data ?? []).map((m) => m.id) };
}

/** 모델 목록(MYH-300). 차례는 믿지 않는다 - 분류 · 정렬은 lib/ai/model-catalog.ts 가 한다 */
export async function listOpenAiModels(key: string, { timeoutMs = 15_000 } = {}) {
  const res = await fetch(`${API}/models`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`OpenAI 모델 목록 ${res.status}`);
  const body = (await res.json()) as { data?: OpenAiModel[] };
  return body.data ?? [];
}
