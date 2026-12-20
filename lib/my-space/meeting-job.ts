/**
 * 회의의 AI 일(MYH-294). 오래 걸리는 AI 일(요약 · 회의록 · 대본 다듬기 · 다시 받아쓰기 ·
 * 오픈클로)은 버튼을 누르면 맡기기만 하고 뒤에서 한다. 하는 일은 회의(meetings.job)에 적어
 * 화면이 한 곳(상태 배지)에서 알리고, 그동안 다른 AI 일은 받지 않는다. 여기는 DB 없는 계산만
 */

export const JOB_KINDS = [
  "file",
  "wrapup",
  "relisten",
  "polish",
  "summary",
  "minutes",
  "title",
  "handoff",
  "refine-transcript",
  "refine-summary",
  "refine-minutes",
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export function isJobKind(value: unknown): value is JobKind {
  return JOB_KINDS.includes(value as JobKind);
}

/** 상태 배지의 말. 목록에는 짧은 말을 쓴다 */
export const JOB_LABEL: Record<JobKind, { long: string; short: string }> = {
  file: { long: "녹음 파일을 받아쓰는 중(길면 몇 분)", short: "받아쓰는 중" },
  wrapup: { long: "요약 · 회의록을 쓰는 중(1~몇 분)", short: "정리하는 중" },
  relisten: { long: "녹음으로 다시 받아쓰는 중(몇 분) - 끝나면 요약 · 회의록도 새로 씁니다", short: "다시 받아쓰는 중" },
  polish: { long: "AI가 대본의 잘못 들은 말을 바로잡는 중(몇 분)", short: "대본 고치는 중" },
  summary: { long: "요약을 만드는 중(1분 안팎)", short: "요약하는 중" },
  minutes: { long: "회의록을 쓰는 중(1분 안팎)", short: "회의록 쓰는 중" },
  title: { long: "제목을 짓는 중", short: "제목 짓는 중" },
  handoff: { long: "오픈클로가 처리하는 중(몇 분)", short: "오픈클로 처리 중" },
  "refine-transcript": { long: "AI가 지시대로 대본을 고치는 중(몇 분)", short: "대본 고치는 중" },
  "refine-summary": { long: "AI가 지시대로 요약을 고치는 중(1분 안팎)", short: "요약 고치는 중" },
  "refine-minutes": { long: "AI가 지시대로 회의록을 고치는 중(1분 안팎)", short: "회의록 고치는 중" },
};

/**
 * 이만큼 지나도 끝나지 않은 일은 멈춘 것으로 본다 - 서버가 다시 떠서 뒤의 일이 사라졌다.
 * 가장 긴 일(녹음 파일 · 다시 받아쓰기)도 이 안에 끝난다
 */
export const JOB_STALE_MS = 45 * 60 * 1000;

type JobRow = { job: string | null; jobAt: Date | null };

/** 지금 하고 있는 AI 일. 없거나 멈췄으면 null */
export function activeJob(row: JobRow, now = Date.now()): JobKind | null {
  if (!row.job || !isJobKind(row.job)) return null;
  if (!row.jobAt || now - row.jobAt.getTime() > JOB_STALE_MS) return null;
  return row.job;
}

/** 시작했지만 끝을 알리지 못하고 멈춘 일 */
export function stalledJob(row: JobRow, now = Date.now()): JobKind | null {
  if (!row.job || !isJobKind(row.job)) return null;
  return activeJob(row, now) ? null : row.job;
}

/**
 * 목록에 보일 요약 미리보기. 「## 요약」 절의 글만 한 줄로 이어 자른다. 그 절이 없으면 앞의
 * 글. 제목 · 목록 기호 · 굵게 · ```myhome 블록은 뺀다
 */
export function summaryPreview(summary: string | null, max = 120) {
  if (!summary?.trim()) return "";
  const body = summary.replace(/```[\s\S]*?(```|$)/g, "");
  const section = /^##\s*요약\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/m.exec(body);
  const text = (section ? section[1] : body)
    .split("\n")
    .map((l) => l.replace(/^\s*(#+|[-*+]|\d+\.)\s*/, "").replace(/\*\*|__|`/g, "").trim())
    .filter(Boolean)
    .join(" ");
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * 받아쓰기 · 다듬기에 넘길 용어집: 환경설정의 용어집 + 회의의 용어집 + 참석자 이름. 줄로 잇는다
 * (받아쓰기 엔진이 줄 · 쉼표로 낱말을 나눈다). 모두 비면 ""
 */
export function mergeGlossary(...parts: (string | null | undefined)[]) {
  return parts
    .map((g) => g?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
}
