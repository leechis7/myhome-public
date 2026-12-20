import { chatGemini, LISTEN_MODELS } from "@/lib/ai/gemini";
import type { Usage } from "@/lib/ai/prices";

/**
 * 회의 녹음 조각을 받아쓴다(MYH-265). Gemini 가 소리를 받는다(inline_data). 오픈클로
 * 게이트웨이는 소리를 받는지 아직 모른다(MYH-268) - 받아쓰기는 Gemini 만 쓴다.
 * 말이 없으면 빈 글자.
 */
const PROMPT = `이 회의 녹음 조각을 한국어로 들리는 그대로 받아써라. 다른 말은 붙이지 마라.
말하는 사람이 바뀌면 줄을 바꿔라. 말이 없거나 알아들을 수 없으면 빈 글자로 답하라.`;

/** 앞 조각은 끝의 이만큼만 넘긴다 - 흐름만 알면 된다 */
const BEFORE_CHARS = 400;

/**
 * 받아쓰기 지시(MYH-287). 30초 조각만 들으면 앞뒤 흐름 · 사람 이름 · 용어를 몰라
 * 틀린다. 앞 조각의 끝과 환경설정의 용어집을 함께 준다. 앞 조각은 다시 쓰지 않게 한다
 */
export function listenPrompt({ before = "", glossary = "" }: { before?: string; glossary?: string } = {}) {
  const lines = [PROMPT];
  const terms = glossary.trim();
  if (terms) lines.push(`\n이 회의에 자주 나오는 이름 · 용어다. 비슷하게 들리면 이 표기로 적어라:\n${terms}`);
  const tail = before.trim().slice(-BEFORE_CHARS);
  if (tail) lines.push(`\n바로 앞 조각에서 받아쓴 글의 끝이다. 흐름을 잡는 데만 쓰고 다시 적지 마라:\n${tail}`);
  return lines.join("\n");
}

export async function transcribeAudio(
  audio: { type: string; data: string },
  key: string,
  context: { before?: string; glossary?: string } = {},
  { models = LISTEN_MODELS, onUsage }: { models?: readonly string[]; onUsage?: (u: Usage) => void } = {},
) {
  const text = await chatGemini(
    [{ role: "user", content: listenPrompt(context), images: [audio] }],
    key,
    // 모델마다 25초 - 붐벼 답이 없으면 다음 모델로 넘어가 30초 조각 안에 끝낸다(MYH-287)
    { timeoutMs: 25_000, temperature: 0, models, onUsage },
  );
  return text.trim();
}
