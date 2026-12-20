/**
 * 받아쓴 대본을 오픈클로가 다듬는다(MYH-287). 소리는 Gemini 가 글로 바꾸고, 잘못 알아들은
 * 말을 앞뒤 흐름 · 용어집으로 바로잡는 일은 오픈클로에 맡긴다.
 *
 * 줄마다 번호를 붙여 보내고 같은 번호로 받는다 - 몇 분째인지(조각의 때)를 그대로 지킨다.
 * 받은 답이 번호가 틀리거나 비면 그 줄은 손대지 않는다
 */

export type PolishLine = { seq: number; text: string };

/** 한 번에 보내는 양. 1시간 대본이 두세 번에 나뉜다 */
const BATCH_CHARS = 8000;

/** 녹음 끊김 표시 등 다듬지 않을 줄 */
export function skipLine(text: string) {
  return !text.trim() || text.startsWith("[녹음 끊김");
}

export function polishBatches(lines: PolishLine[], max = BATCH_CHARS) {
  const out: PolishLine[][] = [];
  let size = 0;
  for (const line of lines.filter((l) => !skipLine(l.text))) {
    const last = out.at(-1);
    if (!last || size + line.text.length > max) {
      out.push([line]);
      size = line.text.length;
    } else {
      last.push(line);
      size += line.text.length;
    }
  }
  return out;
}

/**
 * requests 는 사람이 대본을 이렇게 고쳐 달라고 한 요청(MYH-293) - 회의마다 기억해 둔 것.
 * participants 는 회의에 적어 둔 참석자(MYH-294)
 */
export function polishPrompt(
  lines: PolishLine[],
  {
    glossary,
    title,
    requests = [],
    participants = "",
  }: { glossary: string; title: string; requests?: string[]; participants?: string },
) {
  const asked = requests.map((r) => r.replace(/\s+/g, " ").trim()).filter(Boolean);
  return [
    "아래는 회의 녹음을 기계가 받아쓴 대본이다. 잘못 알아들은 말만 바로잡아라.",
    "",
    "규칙:",
    "- 줄마다 앞의 [번호] 를 그대로 두고, 같은 번호의 줄을 모두 같은 차례로 돌려준다. 줄을 합치거나 나누거나 빼지 않는다.",
    "- 앞뒤 흐름으로 보아 분명히 잘못 들은 낱말 · 띄어쓰기 · 문장부호만 고친다. 말한 내용을 요약하거나 덧붙이거나 바꾸지 않는다.",
    "- 사람 이름 · 회사 · 용어가 용어집과 비슷하게 들렸으면 용어집 표기로 적는다.",
    "- 「음」 「어」 같은 군말은 빼도 된다. 알아들을 수 없는 곳은 그대로 둔다.",
    "- 다른 말 없이 「[번호] 고친 글」 줄만 답한다.",
    "",
    `회의: ${title}`,
    `용어집: ${glossary.trim().replace(/\s*\n\s*/g, ", ") || "(없음)"}`,
    ...(participants.trim() ? [`참석자: ${participants.trim().replace(/\s+/g, " ")} (이름은 이 표기로 적는다)`] : []),
    ...(asked.length
      ? [
          "",
          "사람이 이 대본을 아래처럼 고쳐 달라고 요청했다. 줄 번호 규칙은 지키면서 요청을 반드시 따른다(이름 표기 · 말한 사람 표시 등).",
          "서로 어긋나면 뒤의 요청을 따른다.",
          ...asked.map((r, i) => `${i + 1}. ${r}`),
        ]
      : []),
    "",
    "대본:",
    ...lines.map((l) => `[${l.seq}] ${l.text.replace(/\s*\n\s*/g, " ")}`),
  ].join("\n");
}

/** 답에서 「[번호] 글」 을 읽는다. 보낸 번호만, 빈 글은 버린다 */
export function parsePolished(reply: string, sent: PolishLine[]) {
  const want = new Set(sent.map((l) => l.seq));
  const out = new Map<number, string>();
  for (const raw of reply.split("\n")) {
    const m = raw.trim().match(/^\[(\d+)\]\s*(.*)$/);
    if (!m) continue;
    const seq = Number(m[1]);
    const text = m[2].trim();
    if (want.has(seq) && text && !out.has(seq)) out.set(seq, text);
  }
  return out;
}
