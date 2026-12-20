/**
 * AI 엔진의 차례 · 사용(MYH-246). 책 찾기 출처(lib/books/sources.ts)와 같은 꼴 -
 * 「openclaw,-gemini」(앞이 먼저, - 는 끔). 새 엔진을 붙이려면 여기 한 줄과
 * lib/ai/index.ts 에서 그 엔진을 부르는 길을 더한다. 환경설정 › AI 사용 의 차례
 * 칸에는 저절로 나온다.
 *
 * 받아쓰기(소리 → 글)는 엔진이 따로다(MYH-289) - Claude 는 소리를 받지 않고, OpenAI 는
 * 글 모델과 받아쓰기 모델이 다르다.
 *
 * DB 를 보지 않는다 - 화면에서도 쓴다.
 */

export const AI_ENGINES = {
  openclaw: { label: "오픈클로", needs: "주소 · 토큰" },
  gemini: { label: "Gemini", needs: "API 키" },
  claude: { label: "Claude", needs: "API 키" },
  openai: { label: "OpenAI", needs: "API 키" },
} as const;

export type AiEngine = keyof typeof AI_ENGINES;

export const ENGINE_NAMES = Object.keys(AI_ENGINES) as AiEngine[];

export function isAiEngine(value: unknown): value is AiEngine {
  return typeof value === "string" && Object.hasOwn(AI_ENGINES, value);
}

/** 받아쓰기 엔진(MYH-289) */
export const LISTEN_ENGINES = {
  gemini: { label: "Gemini", needs: "API 키" },
  openai: { label: "OpenAI", needs: "API 키" },
} as const;

export type ListenEngine = keyof typeof LISTEN_ENGINES;

export const LISTEN_NAMES = Object.keys(LISTEN_ENGINES) as ListenEngine[];

export function isListenEngine(value: unknown): value is ListenEngine {
  return typeof value === "string" && Object.hasOwn(LISTEN_ENGINES, value);
}

export type Setting<E extends string> = { engine: E; on: boolean };
export type EngineSetting = Setting<AiEngine>;

function readOrder<E extends string>(stored: string | null | undefined, names: readonly E[]): Setting<E>[] {
  const out: Setting<E>[] = [];
  for (const part of (stored ?? "").split(",")) {
    const off = part.trim().startsWith("-");
    const name = part.trim().replace(/^-/, "") as E;
    if (names.includes(name) && !out.some((e) => e.engine === name)) out.push({ engine: name, on: !off });
  }
  for (const name of names) {
    if (!out.some((e) => e.engine === name)) out.push({ engine: name, on: true });
  }
  return out;
}

/** 저장된 글을 읽는다. 비었으면 처음 값(다 켬, 위의 차례) */
export function readEngines(stored: string | null | undefined): EngineSetting[] {
  return readOrder(stored, ENGINE_NAMES);
}

/** 받아쓰기 엔진의 차례(MYH-289). 비었으면 Gemini 먼저 */
export function readListenEngines(stored: string | null | undefined): Setting<ListenEngine>[] {
  return readOrder(stored, LISTEN_NAMES);
}

export function writeEngines<E extends string>(list: Setting<E>[]) {
  return list.map((e) => (e.on ? e.engine : `-${e.engine}`)).join(",");
}

/** 한 칸 위 · 아래로 */
export function moveEngine<E extends string>(list: Setting<E>[], engine: E, dir: "up" | "down") {
  const i = list.findIndex((e) => e.engine === engine);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/**
 * 일마다 먼저 쓸 엔진(MYH-289). 고르지 않은 일은 위의 차례대로. 고른 엔진이 안 되면
 * 차례의 다음 엔진으로 넘어간다
 */
export const AI_TASKS = {
  meeting: { label: "회의 요약 · 회의록 · 제목" },
  polish: { label: "회의 대본 다듬기" },
  todo: { label: "할 일 · 메모 분류" },
  writing: { label: "글 · 책 · 일기 · 스팸 판정" },
  chat: { label: "AI 대화창" },
} as const;

export type AiTask = keyof typeof AI_TASKS;

export const TASK_NAMES = Object.keys(AI_TASKS) as AiTask[];

export function isAiTask(value: unknown): value is AiTask {
  return typeof value === "string" && Object.hasOwn(AI_TASKS, value);
}

/** 「meeting:claude,polish:claude」 → { meeting: "claude", polish: "claude" } */
export function readTaskEngines(stored: string | null | undefined) {
  const out: Partial<Record<AiTask, AiEngine>> = {};
  for (const part of (stored ?? "").split(",")) {
    const [task, engine] = part.trim().split(":");
    if (isAiTask(task) && isAiEngine(engine)) out[task] = engine;
  }
  return out;
}

export function writeTaskEngines(map: Partial<Record<AiTask, AiEngine>>) {
  return TASK_NAMES.filter((t) => map[t]).map((t) => `${t}:${map[t]}`).join(",");
}

/** 고른 엔진을 맨 앞으로(그 밖은 차례 그대로) */
export function putFirst<T extends { engine: string }>(list: T[], engine: string | undefined) {
  if (!engine) return list;
  const hit = list.filter((a) => a.engine === engine);
  return hit.length ? [...hit, ...list.filter((a) => a.engine !== engine)] : list;
}

/**
 * 엔진마다 고를 수 있는 모델(MYH-289). 첫 것이 처음 값. 받아쓰기 모델은 따로
 */
export const MODEL_CHOICES = {
  claudeModel: [
    { id: "claude-haiku-5-5", label: "Haiku 5.5 (빠르고 쌈)" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5 (균형)" },
    { id: "claude-opus-5-5", label: "Opus 5.5 (가장 정확, 비쌈)" },
  ],
  geminiModel: [
    { id: "", label: "자동 (flash-lite → flash, 받아쓰기는 flash → flash-lite)" },
    { id: "gemini-flash-latest", label: "gemini-flash-latest 하나만" },
    { id: "gemini-flash-lite-latest", label: "gemini-flash-lite-latest 하나만" },
  ],
  openaiModel: [
    { id: "gpt-6-luna", label: "GPT-6 Luna (빠르고 쌈)" },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra (가볍게 균형)" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol (균형)" },
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra (가장 정확, 비쌈)" },
  ],
  openaiListenModel: [
    { id: "gpt-transcribe", label: "gpt-transcribe ($0.0045/분, 권장)" },
    { id: "gpt-4o-mini-transcribe", label: "gpt-4o-mini-transcribe ($0.003/분, 2027-02-26 종료)" },
  ],
} as const;

export type ModelSetting = keyof typeof MODEL_CHOICES;

/**
 * 저장된 모델. 비었거나 모델 이름 꼴이 아니면 처음 값. 화면은 위의 것만 고르게 하고,
 * .env 에는 목록에 없는 모델(새로 나온 것)도 적을 수 있다
 */
export function modelOf(name: ModelSetting, stored: string | null | undefined): string {
  const value = stored?.trim() ?? "";
  return /^[\w.-]{1,80}$/.test(value) ? value : MODEL_CHOICES[name][0].id;
}
