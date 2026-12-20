import { GeminiError, LISTEN_MODELS } from "@/lib/ai/gemini";
import { meterFor } from "@/lib/ai";
import { keywordsOf, transcribeOpenAi, wavSeconds } from "@/lib/ai/openai";
import { transcribeAudio } from "@/lib/ai/transcribe";
import { transcribeFile } from "@/lib/ai/transcribe-file";

/**
 * 받아쓰기 엔진 고르기(MYH-289). 환경설정 › AI 사용 › 받아쓰기 엔진 의 차례대로
 * (lib/ai/engines.ts) 받아쓰고, 앞의 것이 실패하거나 시간이 넘으면 다음 것으로.
 * 부를 때마다 사용량을 남긴다.
 */

export type ListenAccess =
  | { engine: "gemini"; key: string; models?: readonly string[] }
  | { engine: "openai"; key: string; model: string };

type Context = { before?: string; glossary?: string };

/** OpenAI 에 넘기는 앞 글(흐름) - 지시가 아니라 이어지는 말로 준다 */
function openAiPrompt(before = "") {
  const tail = before.trim().slice(-400);
  return tail ? `한국어 회의 녹음. ${tail}` : "한국어 회의 녹음.";
}

async function tryEach<T>(access: ListenAccess[], run: (one: ListenAccess) => Promise<T>) {
  let last: unknown = new GeminiError("error");
  for (const one of access) {
    try {
      return await run(one);
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

/**
 * 짧은 소리(회의 30초 조각 · 일기 · 텔레그램 음성)를 받아쓴다. 엔진마다 25초.
 * seconds 를 모르면 WAV 머리에서 센다
 */
export async function listenClip(
  audio: { type: string; bytes: Buffer },
  access: ListenAccess[],
  context: Context = {},
  { task = "listen", seconds }: { task?: string; seconds?: number } = {},
) {
  const onUsage = meterFor(task);
  const length = seconds ?? wavSeconds(audio.bytes);
  return tryEach(access, async (one) => {
    if (one.engine === "openai") {
      return transcribeOpenAi(audio.bytes, audio.type, one, {
        prompt: openAiPrompt(context.before),
        keywords: keywordsOf(context.glossary ?? ""),
        timeoutMs: 25_000,
        seconds: length,
        onUsage,
      });
    }
    return transcribeAudio({ type: audio.type, data: audio.bytes.toString("base64") }, one.key, context, {
      models: one.models ?? LISTEN_MODELS,
      onUsage: onUsage && ((u) => onUsage({ ...u, seconds: length })),
    });
  });
}

/**
 * 긴 녹음(회의 전체를 9분씩 다시 받아쓰기 · 올린 녹음 파일)을 받아쓴다. OpenAI 는
 * 25MB 가 넘으면 건너뛴다
 */
export async function listenLong(
  bytes: Buffer,
  type: string,
  access: ListenAccess[],
  { glossary = "", before = "" }: Context = {},
  { task = "listen" }: { task?: string } = {},
) {
  const onUsage = meterFor(task);
  const seconds = wavSeconds(bytes);
  // 소리 길이만큼, 적어도 2분 · 많아야 15분
  const wait = Math.min(15 * 60_000, Math.max(120_000, Math.round(bytes.length / 32)));
  return tryEach(access, async (one) => {
    if (one.engine === "openai") {
      return transcribeOpenAi(bytes, type, one, {
        prompt: openAiPrompt(before),
        keywords: keywordsOf(glossary),
        timeoutMs: wait,
        seconds: seconds || undefined,
        onUsage,
      });
    }
    return transcribeFile(bytes, type, one.key, {
      glossary,
      before,
      models: one.models ?? LISTEN_MODELS,
      onUsage: onUsage && ((u) => onUsage({ ...u, seconds })),
    });
  });
}
