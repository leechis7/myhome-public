import { MODEL_CHOICES, type ModelSetting } from "@/lib/ai/engines";
import { priceNote } from "@/lib/ai/prices";

/**
 * AI 설정의 모델 목록(MYH-300). Anthropic · OpenAI 가 돌려준 모델 목록에서 MyHome 이 쓰는
 * 모델만 골라 용도(글 · 받아쓰기)와 계열로 나누고, 계열마다 최신 정식 버전과 바로 전 버전만
 * 남긴다. 같은 버전의 별칭과 날짜가 붙은 스냅샷은 하나로 본다.
 *
 * 받아오기 · 저장은 lib/ai/model-catalog-store.ts. 여기는 DB 도 네트워크도 없는 계산만 -
 * 화면에서도 쓴다.
 */

export type ModelChoice = { id: string; label: string };

/** 계열마다 남길 버전 수 */
export const PER_LINE = 2;

/** Anthropic /v1/models 의 한 줄(쓰는 것만) */
export type AnthropicModel = {
  id: string;
  display_name?: string;
  created_at?: string;
  line?: string;
  lifecycle?: string;
  deprecated_at?: string | null;
};

/** OpenAI /v1/models 의 한 줄(쓰는 것만). shutdown_date 는 「2027-02-26」 꼴 */
export type OpenAiModel = { id: string; created?: number; shutdown_date?: string | null };

/** Claude 계열과 그 설명. 이 차례로 보인다 */
const CLAUDE_LINES: Record<string, string> = {
  haiku: "빠르고 쌈",
  sonnet: "균형",
  opus: "가장 정확, 비쌈",
  fable: "가장 깊이, 가장 비쌈",
};

/** OpenAI 글 모델 계열과 그 설명. 이 차례로 보인다 */
const OPENAI_TEXT_LINES: Record<string, string> = {
  luna: "빠르고 쌈",
  terra: "가볍게 균형",
  sol: "균형",
  astra: "가장 정확, 비쌈",
};

/** OpenAI 받아쓰기 계열. /v1/audio/transcriptions 에 글로 받는 모델만 */
const OPENAI_LISTEN_LINES: Record<string, string> = {
  transcribe: "",
  "mini-transcribe": "",
};

/** 「5-6」 · 「6.2」 · 「5」 → 비교할 수 [5, 6] */
function versionOf(text: string) {
  return text.split(/[.-]/).map(Number);
}

/** 새 버전이 먼저 */
function newerFirst(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

type Parsed = { line: string; version: number[]; key: string; snapshot: boolean };

/**
 * claude-opus-5-6 · claude-opus-4-5-20251101(스냅샷) · claude-opus-5 → 계열 · 버전.
 * 계열은 API 의 line 을 먼저 보고, 없으면 이름에서 읽는다
 */
export function parseClaude(m: AnthropicModel): Parsed | null {
  const hit = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-(\d{8}))?$/.exec(m.id);
  if (!hit) return null;
  const line = (m.line ?? hit[1]).toLowerCase();
  if (!Object.hasOwn(CLAUDE_LINES, line) || line !== hit[1]) return null;
  return { line, version: versionOf(hit[2]), key: `${line}:${hit[2]}`, snapshot: Boolean(hit[3]) };
}

/** gpt-6.2-sol · gpt-6-luna · gpt-6.2-sol-2026-12-01(스냅샷). -healthcare 같은 갈래는 뺀다 */
export function parseOpenAiText(m: OpenAiModel): Parsed | null {
  const hit = /^gpt-(\d+(?:\.\d+)?)-([a-z]+)(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(m.id);
  if (!hit || !Object.hasOwn(OPENAI_TEXT_LINES, hit[2])) return null;
  return { line: hit[2], version: versionOf(hit[1]), key: `${hit[2]}:${hit[1]}`, snapshot: Boolean(hit[3]) };
}

/**
 * gpt-transcribe · gpt-4o-transcribe · gpt-4o-mini-transcribe(-2025-12-15 스냅샷).
 * diarize · live · realtime 은 쓰는 길이 달라 뺀다. 버전 이름이 들쭉날쭉해 차례는 created 로
 */
export function parseOpenAiListen(m: OpenAiModel): Parsed | null {
  // 앞의 세대는 숫자로 시작한다(4o · 5) - gpt-live-transcribe 같은 것은 걸리지 않게
  const hit = /^gpt-(?:(\d[\w.]*?)-)?(mini-)?transcribe(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(m.id);
  if (!hit) return null;
  const line = hit[2] ? "mini-transcribe" : "transcribe";
  return { line, version: [m.created ?? 0], key: `${line}:${hit[1] ?? ""}`, snapshot: Boolean(hit[3]) };
}

/** 계열마다 새 버전부터 PER_LINE 개. 같은 버전은 별칭(스냅샷 아닌 것)을 남긴다 */
function pick<M extends { id: string }>(models: M[], parse: (m: M) => Parsed | null, lines: string[]) {
  const best = new Map<string, { m: M; p: Parsed }>();
  for (const m of models) {
    const p = parse(m);
    if (!p) continue;
    const had = best.get(p.key);
    // 별칭이 스냅샷보다 낫다. 둘 다 스냅샷이면 나중 날짜(이름이 큰 것)
    if (!had || (had.p.snapshot && (!p.snapshot || m.id > had.m.id))) best.set(p.key, { m, p });
  }
  const out: { m: M; p: Parsed }[] = [];
  for (const line of lines) {
    const mine = [...best.values()].filter((x) => x.p.line === line).sort((a, b) => newerFirst(a.p.version, b.p.version));
    out.push(...mine.slice(0, PER_LINE));
  }
  return out;
}

function usable(m: AnthropicModel) {
  return !m.deprecated_at && (!m.lifecycle || m.lifecycle === "active");
}

/** 「Claude Opus 5.6」 → 「Opus 5.6」 */
function claudeName(m: AnthropicModel, p: Parsed) {
  const name = m.display_name?.replace(/^Claude\s+/i, "").trim();
  return name || `${p.line[0].toUpperCase()}${p.line.slice(1)} ${p.version.join(".")}`;
}

function withNote(name: string, note: string, price: string) {
  return `${name} (${[note, price].filter(Boolean).join(" · ")})`;
}

export function claudeChoices(models: AnthropicModel[]): ModelChoice[] {
  return pick(models.filter(usable), parseClaude, Object.keys(CLAUDE_LINES)).map(({ m, p }) => ({
    id: m.id,
    label: withNote(claudeName(m, p), CLAUDE_LINES[p.line], priceNote("claude", m.id)),
  }));
}

/**
 * 최신순으로 받는 Anthropic 목록이 계열마다 PER_LINE 개를 다 모았나. 다 모았으면 다음 쪽을
 * 받지 않는다
 */
export function claudeEnough(models: AnthropicModel[]) {
  const count = new Map<string, Set<string>>();
  for (const m of models.filter(usable)) {
    const p = parseClaude(m);
    if (!p) continue;
    count.set(p.line, (count.get(p.line) ?? new Set()).add(p.key));
  }
  return Object.keys(CLAUDE_LINES).every((line) => (count.get(line)?.size ?? 0) >= PER_LINE);
}

/** 종료일이 지났나. 오늘이 종료일이어도 끝난 것으로 본다 */
function ended(m: OpenAiModel, now: number) {
  const t = m.shutdown_date ? Date.parse(m.shutdown_date) : NaN;
  return Number.isFinite(t) && t <= now;
}

/** 종료일이 잡힌 모델은 「2027-02-26 종료」 를 붙인다 */
function shutdownNote(m: OpenAiModel) {
  return m.shutdown_date ? `${m.shutdown_date.slice(0, 10)} 종료` : "";
}

export function openAiTextChoices(models: OpenAiModel[], now = Date.now()): ModelChoice[] {
  const live = models.filter((m) => !ended(m, now));
  return pick(live, parseOpenAiText, Object.keys(OPENAI_TEXT_LINES)).map(({ m, p }) => ({
    id: m.id,
    label: withNote(
      `GPT-${p.version.join(".")} ${p.line[0].toUpperCase()}${p.line.slice(1)}`,
      [OPENAI_TEXT_LINES[p.line], shutdownNote(m)].filter(Boolean).join(", "),
      priceNote("openai", m.id),
    ),
  }));
}

export function openAiListenChoices(models: OpenAiModel[], now = Date.now()): ModelChoice[] {
  const live = models.filter((m) => !ended(m, now));
  return pick(live, parseOpenAiListen, Object.keys(OPENAI_LISTEN_LINES)).map(({ m }) => ({
    id: m.id,
    label: withNote(m.id, shutdownNote(m), priceNote("openai", m.id)),
  }));
}

/** 저장해 둔 목록(받아온 것) */
export type ModelCatalog = {
  claude?: { at: string; models: ModelChoice[] };
  openai?: { at: string; text: ModelChoice[]; listen: ModelChoice[] };
};

/**
 * 칸마다 보일 모델. 받아온 목록이 없거나 비었으면 코드에 둔 목록(MODEL_CHOICES)을 쓴다.
 * 처음 값(MODEL_CHOICES 의 첫 것)과 지금 고른 모델은 목록에서 빠졌어도 남긴다 - 고른 것이
 * 저절로 바뀌지 않게
 */
export function choicesFor(name: ModelSetting, catalog: ModelCatalog | null, current?: string | null): ModelChoice[] {
  const builtIn: readonly ModelChoice[] = MODEL_CHOICES[name];
  const fetched =
    name === "claudeModel"
      ? catalog?.claude?.models
      : name === "openaiModel"
        ? catalog?.openai?.text
        : name === "openaiListenModel"
          ? catalog?.openai?.listen
          : undefined;
  const list = fetched?.length ? [...fetched] : [...builtIn];
  const keep = (id: string | null | undefined, why: string) => {
    if (id === undefined || id === null || list.some((c) => c.id === id)) return;
    const known = builtIn.find((c) => c.id === id);
    list.unshift(known ?? { id, label: `${id} (${why})` });
  };
  keep(current?.trim() || undefined, "지금 고른 모델");
  keep(builtIn[0]?.id, "처음 값");
  return list;
}
