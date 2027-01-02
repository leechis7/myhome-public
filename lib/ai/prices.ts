/**
 * AI 사용 비용 어림(MYH-289). 공식 가격표(2026-11)의 표준 가격, 달러.
 * - Claude: 100만 토큰당 입력 · 출력. Haiku 5.5 는 한 번에 10만 토큰이 넘으면 비싸진다
 * - OpenAI: 글 모델은 100만 토큰당 입력 · 출력, 받아쓰기는 소리 1분당
 * - Gemini: 무료 등급으로 쓴다(MYH-233) - 0 으로 센다
 * - 오픈클로: 게이트웨이 뒤의 구독으로 쓴다 - 0 으로 센다
 * 가격이 바뀌면 여기만 고친다. 실제 청구는 각 회사의 사용량 화면이 맞다.
 */

type Rate = { input: number; output: number };

const CLAUDE: Record<string, Rate & { long?: Rate & { over: number } }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, long: { over: 100_000, input: 0.5, output: 2.5 } },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-fable-5-2": { input: 8, output: 40 },
};

const OPENAI_TEXT: Record<string, Rate> = {
  "gpt-6-luna": { input: 0.1, output: 0.5 },
  "gpt-6.1-terra": { input: 1, output: 5 },
  "gpt-6.2-sol": { input: 2, output: 10 },
  "gpt-6.2-astra": { input: 8, output: 40 },
};

const OPENAI_LISTEN: Record<string, number> = {
  "gpt-transcribe": 0.0045,
  "gpt-4o-mini-transcribe": 0.003,
  "gpt-4o-transcribe": 0.006,
  "whisper-1": 0.006,
};

export type Usage = {
  engine: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  /** 받아쓴 소리 길이(초) */
  seconds?: number;
};

/** 어림 비용(달러). 모르는 모델은 0 */
export function costOf({ engine, model, inputTokens = 0, outputTokens = 0, seconds = 0 }: Usage) {
  if (engine === "claude") {
    const p = CLAUDE[model];
    if (!p) return 0;
    const rate = p.long && inputTokens > p.long.over ? p.long : p;
    return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
  }
  if (engine === "openai") {
    const text = OPENAI_TEXT[model];
    if (text) return (inputTokens * text.input + outputTokens * text.output) / 1_000_000;
    return ((OPENAI_LISTEN[model] ?? 0) * seconds) / 60;
  }
  return 0;
}

/**
 * 단가를 아는 모델인가(MYH-300). Claude · OpenAI 만 돈이 든다 - 그 밖(Gemini 무료 등급 ·
 * 오픈클로)은 늘 안다고 본다. 모르는 모델의 비용은 0 이 아니라 「비용 추정 불가」 로 보인다
 */
export function hasPrice(engine: string, model: string) {
  if (engine === "claude") return Object.hasOwn(CLAUDE, model);
  if (engine === "openai") return Object.hasOwn(OPENAI_TEXT, model) || Object.hasOwn(OPENAI_LISTEN, model);
  return true;
}

/** 모델 목록에 붙일 단가. 「$2 / $10」 · 「$0.0045/분」 · 「비용 추정 불가」 */
export function priceNote(engine: "claude" | "openai", model: string) {
  const table: Record<string, Rate> = engine === "claude" ? CLAUDE : OPENAI_TEXT;
  if (Object.hasOwn(table, model)) return `$${table[model].input} / $${table[model].output}`;
  if (engine === "openai" && Object.hasOwn(OPENAI_LISTEN, model)) return `$${OPENAI_LISTEN[model]}/분`;
  return "비용 추정 불가";
}

/** 0.0123 → 「$0.012」, 아주 작으면 「$0.001 미만」 */
export function formatUsd(usd: number) {
  if (usd === 0) return "$0";
  if (usd < 0.001) return "$0.001 미만";
  return `$${usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}`;
}
