import { GeminiError } from "@/lib/ai/gemini";
import type { AnthropicModel } from "@/lib/ai/model-catalog";
import type { ChatTurn } from "@/lib/ai/openclaw";
import type { Usage } from "@/lib/ai/prices";

/**
 * Claude 부르기(MYH-289). Messages API 에 글(과 그림)을 보내고 답한 글을 받는다.
 * 소리는 받지 않는다 - 받아쓰기는 Gemini · OpenAI 가 한다.
 *
 * 키는 서버에서만 쓰고 브라우저로 보내지 않는다.
 */

/**
 * 키는 워크스페이스 범위로 만든다. 조직 범위 키는 요청마다 anthropic-workspace-id 헤더가
 * 있어야 해서 400 이 난다(MYH-289)
 */
export type ClaudeAccess = { key: string; model: string };

const API = "https://api.anthropic.com/v1";
/** API 버전 헤더. 최신 버전을 쓴다 */
const VERSION = "2026-10-21";

function send(url: string, key: string, init: RequestInit) {
  return fetch(url, {
    ...init,
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": VERSION },
    cache: "no-store",
  });
}

function toClaude({ role, content, images }: ChatTurn) {
  if (!images?.length) return { role, content: content || "…" };
  return {
    role,
    content: [
      ...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.type, data: i.data } })),
      ...(content ? [{ type: "text", text: content }] : []),
    ],
  };
}

/** 대화를 통째로 넘기고 다음 답을 받는다 */
export async function chatClaude(
  messages: ChatTurn[],
  { key, model }: ClaudeAccess,
  {
    timeoutMs,
    temperature = 0.3,
    system,
    maxTokens = 16_000,
    onUsage,
  }: {
    timeoutMs: number;
    temperature?: number;
    system?: string;
    maxTokens?: number;
    onUsage?: (u: Usage) => void;
  },
) {
  const res = await send(`${API}/messages`, key, {
    method: "POST",
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      ...(system ? { system } : {}),
      messages: messages.map(toClaude),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  // 429 는 한도, 529 는 저쪽이 붐빔. 까닭(크레딧 · 한도 …)은 서버 기록에 남긴다 - 키는 들어 있지 않다
  if (!res.ok) {
    console.warn(`[ai] Claude ${res.status}: ${await errorOf(res)}`);
    throw new GeminiError(res.status === 429 || res.status === 529 ? "quota" : "error");
  }
  const body = (await res.json()) as {
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
  };
  const u = body.usage;
  if (u) {
    onUsage?.({
      engine: "claude",
      model,
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
    });
  }
  return (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
}

/** 오류 응답의 설명(error.message). 없으면 빈 글자 */
export async function errorOf(res: Response) {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    const message = typeof body.error === "string" ? body.error : body.error?.message;
    return (message ?? "").slice(0, 300);
  } catch {
    return "";
  }
}

/**
 * 모델 목록(MYH-300). Anthropic 은 최신순으로 준다 - enough 가 참이면(계열마다 필요한 버전을
 * 다 모았다) 다음 쪽을 받지 않는다. 많아야 pages 쪽
 */
export async function listClaudeModels(
  key: string,
  enough: (models: AnthropicModel[]) => boolean,
  { pages = 5, timeoutMs = 15_000 } = {},
) {
  const models: AnthropicModel[] = [];
  let after = "";
  for (let i = 0; i < pages; i++) {
    const res = await send(`${API}/models?limit=20${after ? `&after_id=${encodeURIComponent(after)}` : ""}`, key, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Claude 모델 목록 ${res.status}`);
    const body = (await res.json()) as { data?: AnthropicModel[]; has_more?: boolean; last_id?: string };
    models.push(...(body.data ?? []));
    if (!body.has_more || !body.last_id || enough(models)) break;
    after = body.last_id;
  }
  return models;
}

/** 키가 되는지(MYH-289). 모델 목록만 받는다 - 돈이 들지 않는다 */
export async function testClaudeKey(key: string) {
  const res = await send(`${API}/models?limit=100`, key, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return { ok: false as const, status: res.status, message: await errorOf(res) };
  const body = (await res.json()) as { data?: { id: string }[] };
  return { ok: true as const, models: (body.data ?? []).map((m) => m.id) };
}
