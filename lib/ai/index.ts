import { chatClaude, type ClaudeAccess } from "@/lib/ai/claude";
import { chatOpenAi, type OpenAiAccess } from "@/lib/ai/openai";
import { chatGemini, GeminiError, MODELS } from "@/lib/ai/gemini";
import {
  askOpenClaw,
  chatOpenClaw,
  pickJson,
  withJsonShape,
  type ChatImage,
  type ChatTurn,
  type OpenClawAccess,
} from "@/lib/ai/openclaw";
import type { Usage } from "@/lib/ai/prices";

export type { ChatImage, ChatTurn };

/**
 * AI 엔진 부르기(MYH-246). 환경설정 › AI 사용 에서 켠 엔진을 정한 차례대로
 * 묻는다(lib/ai/engines.ts). 앞의 것이 안 되면 다음 것으로. 쓸 것이 하나도
 * 없으면 null - 부르는 쪽이 규칙 · 줄이기로 간다.
 *
 * task 가 붙은 엔진은 부를 때마다 사용량을 남긴다(MYH-289, lib/ai/usage.ts).
 */

export type AiEngineAccess = (
  | ({ engine: "openclaw" } & OpenClawAccess)
  | { engine: "gemini"; key: string; models?: readonly string[] }
  | ({ engine: "claude" } & ClaudeAccess)
  | ({ engine: "openai" } & OpenAiAccess)
) & { task?: string };

/** 쓸 엔진들(차례대로) */
export type AiAccess = AiEngineAccess[];

/** 문자열은 Gemini 키(예전 꼴). 쓸 엔진이 하나도 없으면 null */
export function aiAccess(value: AiAccess | string | null | undefined): AiAccess | null {
  if (!value) return null;
  const list: AiAccess = typeof value === "string" ? [{ engine: "gemini", key: value }] : value;
  return list.length > 0 ? list : null;
}

/** 사용량을 남기는 함수(task 가 있을 때만). DB 는 쓸 때 불러온다 - 단위 시험은 DB 없이 돈다 */
export function meterFor(task: string | undefined) {
  if (!task) return undefined;
  return (u: Usage) => {
    void import("@/lib/ai/usage").then((m) => m.recordUsage(task, u)).catch(() => {});
  };
}

type AskOptions = { timeoutMs: number; temperature?: number; schema?: Record<string, unknown> };

/** 차례대로 묻고 처음 받은 답을 돌려준다. 다 실패하면 마지막 까닭을 던진다 */
export async function askAi(prompt: string, access: AiAccess, options: AskOptions) {
  let last: unknown = new GeminiError("error");
  for (const one of access) {
    const onUsage = meterFor(one.task);
    try {
      if (one.engine === "openclaw") return await askOpenClaw(prompt, one, { ...options, onUsage });
      if (one.engine === "claude" || one.engine === "openai") {
        const { schema, ...rest } = options;
        const content = schema ? withJsonShape(prompt, schema) : prompt;
        const turn = [{ role: "user" as const, content }];
        const text =
          one.engine === "claude"
            ? await chatClaude(turn, one, { ...rest, onUsage })
            : await chatOpenAi(turn, one, { ...rest, onUsage });
        return schema ? pickJson(text) : text;
      }
      return await chatGemini([{ role: "user", content: prompt }], one.key, {
        ...options,
        models: one.models ?? MODELS,
        onUsage,
      });
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

/**
 * 대화(MYH-248). 대화를 통째로 차례대로 엔진에 넘기고, 처음 받은 답과 답한
 * 엔진을 돌려준다. 다 실패하면 마지막 까닭을 던진다.
 */
export async function chatAi(
  messages: ChatTurn[],
  access: AiAccess,
  options: { timeoutMs: number; system?: string },
) {
  let last: unknown = new GeminiError("error");
  for (const one of access) {
    const onUsage = meterFor(one.task);
    try {
      const text =
        one.engine === "openclaw"
          ? await chatOpenClaw(messages, one, { ...options, onUsage })
          : one.engine === "claude"
            ? await chatClaude(messages, one, { ...options, onUsage })
            : one.engine === "openai"
              ? await chatOpenAi(messages, one, { ...options, onUsage })
              : await chatGemini(messages, one.key, { ...options, models: one.models ?? MODELS, onUsage });
      if (text.trim()) return { text: text.trim(), engine: one.engine };
      last = new GeminiError("error");
    } catch (error) {
      last = error;
    }
  }
  throw last;
}
