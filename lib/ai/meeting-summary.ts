import { askAi, type AiAccess } from "@/lib/ai";

/**
 * 회의가 끝나면 대본으로 요약 · 결정 · 할 일을 쓴다(MYH-266). 할 일 · 일정은 AI 비서와
 * 같은 ```myhome 블록으로 적게 해 회의 화면이 카드로 보인다 - 누를 때만 넣는다.
 */

/** 대본이 이보다 길면 앞뒤를 남기고 가운데를 줄인다(엔진의 한도) */
const MAX_CHARS = 60_000;

function clip(text: string) {
  if (text.length <= MAX_CHARS) return text;
  const half = MAX_CHARS / 2;
  return `${text.slice(0, half)}\n…(가운데 줄임)…\n${text.slice(-half)}`;
}

/**
 * 사람이 다듬어 달라고 한 요청(MYH-293)을 프롬프트에 붙인다. 회의마다 기억해 둔 것이라
 * AI 가 다시 만들 때도 지킨다. 없으면 빈 글자
 */
export function requestsBlock(requests: string[] = []) {
  const list = requests.map((r) => r.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (list.length === 0) return "";
  return `
이 회의에 대해 사람이 아래처럼 요청했다. 양식은 지키면서 요청을 반드시 따른다. 요청이 알려 준 사실(이름 표기 ·
참석자 등)은 사실로 받아들이고, 서로 어긋나면 뒤의 요청을 따른다.
${list.map((r, i) => `${i + 1}. ${r}`).join("\n")}
`;
}

/** 회의마다 적어 둔 참석자 · 용어집(MYH-294) */
export type MeetingNotes = { participants?: string; glossary?: string };

/**
 * 참석자 · 용어집(MYH-294)을 프롬프트에 붙인다. 사람이 적은 사실이라 대본보다 믿는다 -
 * 받아쓰기가 이름 · 용어를 틀리게 적었으면 이것으로 바로잡는다. 없으면 빈 글자
 */
export function notesBlock({ participants, glossary }: MeetingNotes = {}) {
  const who = participants?.trim();
  const words = glossary?.trim();
  if (!who && !words) return "";
  return `
사람이 이 회의에 대해 적어 둔 것이다. 대본보다 믿고, 대본이 이름 · 용어를 틀리게 적었으면 이것으로 바로잡는다.
${who ? `참석자: ${who.replace(/\s+/g, " ")}\n` : ""}${words ? `용어: ${words.replace(/\s+/g, " ")}\n` : ""}`;
}

/** AI 가 지은 회의 제목의 길이 한도(MYH-278) */
const MAX_TITLE = 60;

export function meetingPrompt(
  transcript: string,
  day: string,
  title: string,
  requests: string[] = [],
  notes: MeetingNotes = {},
) {
  return `다음은 「${title}」 회의(${day}, 한국)를 받아쓴 대본이다. 받아쓰기라 틀린 글자가 있을 수 있다.
한국어 마크다운으로 맨 앞에 제목 한 줄, 그다음 아래 세 절만 쓴다. 대본에 없는 것은 지어내지 않는다.

첫 줄은 「# 」 뒤에 바로 제목을 쓴다(예: 「# 4분기 견적 일정 정리」). 무엇을 다룬 회의인지 알 수 있게
30자 안팎, 「회의」 · 날짜는 넣지 않는다.
## 요약
세 줄 안팎.
## 결정한 것
목록. 없으면 「없음」.
## 할 일
목록(누가 · 무엇을 · 언제까지, 아는 것만). 없으면 「없음」.

그리고 할 일 · 날이 정해진 일정마다 맨 끝에 아래 꼴의 블록을 붙인다(여러 개면 JSON 배열 하나).
날짜는 YYYY-MM-DD(「금요일」 같은 말은 회의 날 기준으로 바꾼다), 시각은 HH:MM, 모르면 null.
\`\`\`myhome
[{"action":"todo","title":"견적서 보내기","startOn":null,"dueOn":"2026-10-23","startTime":null,"endTime":null}]
\`\`\`
${notesBlock(notes)}${requestsBlock(requests)}
대본:
${clip(transcript)}`;
}

/**
 * 요약 맨 앞의 「# 제목」 한 줄을 떼어 낸다(MYH-278). 없으면 title 은 null, 요약은 그대로.
 * 따옴표 · 「」 · 「제목:」 을 벗기고 길면 자른다
 */
export function splitMeetingTitle(reply: string): { title: string | null; summary: string } {
  // 「# 제목」 을 머리로 쓰고 다음 줄에 제목을 적는 수도 있다 - 그 줄을 제목으로
  const match = reply.match(/^\s*#\s+제목\s*\n+(?!#)(.+)\n?/) ?? reply.match(/^\s*#\s+(?!#)(.+)\n?/);
  if (!match) return { title: null, summary: reply.trim() };
  const title = match[1]
    .trim()
    .replace(/^제목\s*[:：]\s*/, "")
    .replace(/^["'「『](.*)["'」』]$/, "$1")
    .trim()
    .slice(0, MAX_TITLE)
    .trim();
  return { title: title || null, summary: reply.slice(match[0].length).trim() };
}

/** 제목만 다시 짓는다(MYH-278). 요약이 있으면 요약으로, 없으면 대본으로 */
export function titlePrompt(text: string, day: string) {
  return `다음은 ${day}(한국) 회의의 기록이다. 받아쓰기라 틀린 글자가 있을 수 있다.
이 회의의 제목 한 줄만 「# 」 뒤에 써라(예: 「# 4분기 견적 일정 정리」). 다른 말은 쓰지 않는다.
무엇을 다룬 회의인지 알 수 있게 30자 안팎, 「회의」 · 날짜는 넣지 않는다.

기록:
${clip(text)}`;
}

export async function titleMeeting(text: string, day: string, access: AiAccess) {
  const reply = await askAi(titlePrompt(text, day), access, { timeoutMs: 60_000 });
  const { title, summary } = splitMeetingTitle(reply);
  // 「# 」 없이 제목만 쓰는 수도 있다 - 한 줄이면 그것을 제목으로
  return title ?? (summary && !summary.includes("\n") ? splitMeetingTitle(`# ${summary}`).title : null);
}

export async function summarizeMeeting(
  transcript: string,
  { day, title, requests, ...notes }: { day: string; title: string; requests?: string[] } & MeetingNotes,
  access: AiAccess,
) {
  return splitMeetingTitle(
    await askAi(meetingPrompt(transcript, day, title, requests, notes), access, { timeoutMs: 120_000 }),
  );
}

/**
 * 회의록(MYH-287). 요약은 세 줄 · 결정 · 할 일만 추린다. 회의록은 남에게 돌릴 수 있는
 * 정식 양식이다 - 안건별 논의 내용까지 적는다. when 은 「2026-11-28 14:00 ~ 15:10」 꼴
 */
export function minutesPrompt(
  transcript: string,
  { when, title, requests, participants, glossary }: { when: string; title: string; requests?: string[] } & MeetingNotes,
) {
  return `다음은 「${title}」 회의(${when}, 한국)를 받아쓴 대본이다. 받아쓰기라 틀린 글자가 있을 수 있다 -
앞뒤 흐름으로 바로잡되, 대본에 없는 내용은 지어내지 않는다. 「[녹음 끊김 …]」 은 녹음이 빠진 구간이다.

이 대본으로 정식 회의록을 한국어 마크다운으로 써라. 아래 양식만 쓰고 앞뒤에 다른 말은 붙이지 않는다.
문장은 「~함」 · 「~하기로 함」 처럼 짧은 보고체로 쓴다.

## 회의 개요
- 회의명: (내용에 맞게 다듬어도 된다)
- 일시: ${when}
- 참석자: ${participants?.trim() ? "사람이 적어 둔 참석자(아래)를 쓴다" : "대본에서 이름 · 직함을 알 수 있는 사람만. 모르면 「대본에서 확인되지 않음」"}
## 안건
번호 목록.
## 논의 내용
안건마다 「### 1. 안건 이름」 아래에 누가 무엇을 말했는지 요점을 목록으로.
## 결정 사항
목록. 없으면 「없음」.
## 할 일
| 담당 | 할 일 | 기한 |
표. 모르는 칸은 「-」. 없으면 표 대신 「없음」.
## 기타
다음 회의 · 남은 쟁점 · 녹음이 빠진 구간. 없으면 이 절은 쓰지 않는다.
${notesBlock({ participants, glossary })}${requestsBlock(requests)}
대본:
${clip(transcript)}`;
}

export async function writeMinutes(
  transcript: string,
  meta: { when: string; title: string; requests?: string[] } & MeetingNotes,
  access: AiAccess,
) {
  return (await askAi(minutesPrompt(transcript, meta), access, { timeoutMs: 180_000 })).trim();
}

/**
 * 사람이 요청한 대로 요약 · 회의록을 다듬는다(MYH-293). 처음부터 다시 쓰지 않고 지금 글을
 * 고친다 - 요청과 상관없는 곳은 그대로 둔다. earlier 는 전에 한 요청(계속 지킨다)
 */
export function refinePrompt(
  kind: "summary" | "minutes",
  current: string,
  transcript: string,
  {
    request,
    earlier = [],
    when,
    title,
    participants,
    glossary,
  }: { request: string; earlier?: string[]; when: string; title: string } & MeetingNotes,
) {
  const name = kind === "summary" ? "요약" : "회의록";
  const before = earlier.map((r) => r.replace(/\s+/g, " ").trim()).filter(Boolean);
  return `다음은 「${title}」 회의(${when}, 한국)의 ${name}과 그 바탕이 된 대본이다. 사람이 이 ${name}을 고쳐 달라고 요청했다.
요청대로 고친 ${name} 전체를 한국어 마크다운으로 다시 써라.

규칙:
- 요청한 곳만 고치고, 상관없는 곳은 글자 그대로 둔다.
- 지금 ${name}의 양식(절 제목 · 표${kind === "summary" ? " · 맨 끝의 \`\`\`myhome 블록" : ""})을 지킨다.${kind === "summary" ? " 맨 앞에 「# 제목」 줄은 쓰지 않는다." : ""}
- 대본에 없는 내용은 지어내지 않는다. 다만 요청이 알려 준 사실(이름 표기 · 참석자 등)은 사실로 받아들인다.
- 앞뒤에 다른 말은 붙이지 않는다.
${notesBlock({ participants, glossary })}
이번 요청:
${request.trim()}
${before.length ? `\n전에 한 요청(계속 지킨다. 이번 요청과 어긋나면 이번 요청을 따른다):\n${before.map((r, i) => `${i + 1}. ${r}`).join("\n")}\n` : ""}
지금 ${name}:
${current.trim()}

대본:
${clip(transcript)}`;
}

export async function refineText(
  kind: "summary" | "minutes",
  current: string,
  transcript: string,
  meta: { request: string; earlier?: string[]; when: string; title: string } & MeetingNotes,
  access: AiAccess,
) {
  const reply = (await askAi(refinePrompt(kind, current, transcript, meta), access, { timeoutMs: 180_000 })).trim();
  // 요약은 제목 줄을 쓰지 말라고 했지만, 썼으면 뗀다
  return kind === "summary" ? splitMeetingTitle(reply).summary : reply;
}

/** 호출어(MYH-267)의 처음 값 */
export const DEFAULT_WAKE_WORDS = ["비서"];

/**
 * 환경설정의 호출어 「푸딩, 비서」 → ["푸딩", "비서"]. 끝의 「아 · 야 · 님」 은
 * 뗀다(「푸딩아」 라고 적어도 「푸딩님」 까지 알아듣게). 비면 처음 값
 */
export function readWakeWords(value: string | null | undefined) {
  const words = (value ?? "")
    .split(/[,，\n]/)
    .map((w) => w.trim().replace(/(아|야|님)$/, "").trim())
    .filter((w) => w.length > 0)
    .slice(0, 10);
  return words.length ? words : DEFAULT_WAKE_WORDS;
}

/** 회의 중 비서를 부른 말인가(MYH-267). 「푸딩아」 · 「푸딩님」 · 「AI 비서」 */
export function callsAssistant(text: string, words: string[] = DEFAULT_WAKE_WORDS) {
  return words.some((w) => text.includes(w));
}

export function commandPrompt(said: string, before: string, day: string, name = DEFAULT_WAKE_WORDS[0]) {
  return `회의(${day}, 한국)를 받아쓰는 중에 누군가 비서(「${name}」)를 불러 일을 시켰다. 받아쓰기라 틀린 글자가 있을 수 있다.
비서에게 시킨 일만 골라 짧게 한 줄로 확인하고, 할 일 · 메모마다 아래 꼴의 블록을 붙인다. 시킨 일이 없으면 「시킨 일 없음」 한 줄만 쓴다.
날짜는 YYYY-MM-DD(회의 날 기준), 시각은 HH:MM, 모르면 null.
\`\`\`myhome
{"action":"todo","title":"…","startOn":null,"dueOn":null,"startTime":null,"endTime":null}
\`\`\`
\`\`\`myhome
{"action":"memo","text":"…"}
\`\`\`

바로 앞 30초:
${before || "(없음)"}

비서를 부른 30초:
${said}`;
}

export async function meetingCommand(
  said: string,
  before: string,
  day: string,
  access: AiAccess,
  name?: string,
) {
  return (await askAi(commandPrompt(said, before, day, name), access, { timeoutMs: 60_000 })).trim();
}

/** 오픈클로에 맡길 글(MYH-268). 밖으로 나가는 일은 하기 전에 묻게 한다 */
export function handoffPrompt(
  transcript: string,
  summary: string | null,
  day: string,
  title: string,
  notes: MeetingNotes = {},
) {
  return `「${title}」 회의(${day}, 한국)의 기록이다. 회의에서 나온 일 가운데 네가 가진 도구로 처리할 수 있는 것을 처리해 줘.
- 할 일 · 메모는 홈페이지(myhome 스킬)에 넣어도 된다
- 메일 · 메시지 보내기, 일정 초대처럼 다른 사람에게 닿는 일은 하지 말고 「이렇게 하면 된다」 고 초안만 보여 줘
- 끝나면 한 일 · 못 한 일 · 사람이 해야 할 일을 한국어로 짧게 알려 줘
${notesBlock(notes)}

${summary ? `요약:\n${summary}\n\n` : ""}대본:
${clip(transcript)}`;
}

