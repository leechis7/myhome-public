import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, meetingChunks, meetingRequests, meetings, meetingTranscripts } from "@/lib/db";
import { decryptText, encryptText } from "@/lib/security/secret-crypto";
import { JOB_STALE_MS, mergeGlossary, type JobKind } from "@/lib/my-space/meeting-job";

/**
 * 회의(MYH-265). 녹음하며 30초씩 받아쓴 조각을 쌓는다. 제목 · 조각 글 · 요약은
 * 암호화한다 - 참석자의 말이 들어 있다. 암호화 · 복호화는 여기 한 곳에서 한다.
 */

function open(envelope: string | null) {
  if (envelope === null) return null;
  try {
    return decryptText(envelope);
  } catch {
    return null;
  }
}

const titleFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export async function createMeeting(title?: string, source: "live" | "file" = "live") {
  const name = title?.trim() || `${titleFmt.format(new Date())} 회의`;
  const [row] = await getDb()
    .insert(meetings)
    .values({ title: encryptText(name.slice(0, 200)), source })
    .returning({ id: meetings.id });
  return row.id;
}

/** 조각 하나를 남긴다. 같은 번호가 이미 있으면 버린다(다시 보낸 것) */
export async function addMeetingChunk(meetingId: number, seq: number, text: string) {
  await getDb()
    .insert(meetingChunks)
    .values({ meetingId, seq, text: encryptText(text) })
    .onConflictDoNothing();
}

/**
 * 대본을 통째로 바꾼다(MYH-287 - 전체 녹음으로 다시 받아쓴 것). at 은 그 줄이 시작된
 * 때 - 회의 화면이 받아쓴 때(created_at)로 「몇 분째」 를 보여서, 그 자리에 넣는다
 */
export async function replaceMeetingChunks(meetingId: number, lines: { text: string; at: Date }[]) {
  await getDb().transaction(async (tx) => {
    await tx.delete(meetingChunks).where(eq(meetingChunks.meetingId, meetingId));
    if (lines.length === 0) return;
    await tx.insert(meetingChunks).values(
      lines.map((l, seq) => ({ meetingId, seq, text: encryptText(l.text), createdAt: l.at })),
    );
  });
}

/** 조각 글만 바꾼다(오픈클로가 다듬은 대본, MYH-287). 때는 그대로 */
export async function updateMeetingChunkTexts(meetingId: number, texts: Map<number, string>) {
  if (texts.size === 0) return;
  await getDb().transaction(async (tx) => {
    for (const [seq, text] of texts) {
      await tx
        .update(meetingChunks)
        .set({ text: encryptText(text) })
        .where(and(eq(meetingChunks.meetingId, meetingId), eq(meetingChunks.seq, seq)));
    }
  });
}

/** 조각을 지운다(대본 고치기에서 비운 줄, MYH-287) */
export async function deleteMeetingChunks(meetingId: number, seqs: number[]) {
  if (seqs.length === 0) return;
  await getDb()
    .delete(meetingChunks)
    .where(and(eq(meetingChunks.meetingId, meetingId), inArray(meetingChunks.seq, seqs)));
}

/**
 * 뒤에서 할 AI 일을 맡는다(MYH-294). 다른 일을 하고 있으면(멈춘 것은 빼고) false - 한 회의에
 * 한 번에 한 일만 한다. 맡으면 지난 실패는 지운다
 */
export async function claimJob(id: number, kind: JobKind) {
  if (!Number.isSafeInteger(id)) return false;
  const stale = new Date(Date.now() - JOB_STALE_MS);
  const rows = await getDb()
    .update(meetings)
    .set({ job: kind, jobAt: new Date(), jobError: null })
    .where(and(eq(meetings.id, id), or(isNull(meetings.job), isNull(meetings.jobAt), lt(meetings.jobAt, stale))))
    .returning({ id: meetings.id });
  return rows.length > 0;
}

/** 맡은 일을 끝낸다. error 가 있으면 화면에 남긴다 */
export async function finishJob(id: number, error: string | null = null) {
  await getDb()
    .update(meetings)
    .set({ job: null, jobAt: null, jobError: error?.slice(0, 500) ?? null })
    .where(eq(meetings.id, id));
}

/** 화면에 남은 실패를 지운다(✕) - 멈춘 일도 함께 */
export async function clearJobError(id: number) {
  await getDb()
    .update(meetings)
    .set({ jobError: null })
    .where(eq(meetings.id, id));
  const stale = new Date(Date.now() - JOB_STALE_MS);
  await getDb()
    .update(meetings)
    .set({ job: null, jobAt: null })
    .where(and(eq(meetings.id, id), lt(meetings.jobAt, stale)));
}

/** 참석자 · 용어집(MYH-294)을 남긴다(암호화). 비우면 지운다 */
export async function saveMeetingNotes(id: number, notes: { participants: string; glossary: string }) {
  const seal = (v: string) => (v.trim() ? encryptText(v.trim().slice(0, MAX_NOTES_CHARS)) : null);
  await getDb()
    .update(meetings)
    .set({ participants: seal(notes.participants), glossary: seal(notes.glossary) })
    .where(eq(meetings.id, id));
}

/** 참석자 · 용어집 글의 길이 한도 */
export const MAX_NOTES_CHARS = 2000;

/**
 * 받아쓰기에 넘길 이 회의의 낱말: 용어집 + 참석자 이름(MYH-294). 30초 조각마다 부른다 -
 * 회의 · 본문을 다 읽지 않는다. 없으면 ""
 */
export async function meetingTerms(id: number) {
  const [row] = await getDb()
    .select({ glossary: meetings.glossary, participants: meetings.participants })
    .from(meetings)
    .where(eq(meetings.id, id))
    .limit(1);
  return mergeGlossary(open(row?.glossary ?? null), open(row?.participants ?? null));
}

/** 이 조각 바로 앞 조각의 글(비서를 불렀을 때 앞뒤를 보려고, MYH-267). 없으면 "" */
export async function previousChunkText(meetingId: number, seq: number) {
  const [row] = await getDb()
    .select({ text: meetingChunks.text })
    .from(meetingChunks)
    .where(and(eq(meetingChunks.meetingId, meetingId), lt(meetingChunks.seq, seq)))
    .orderBy(desc(meetingChunks.seq))
    .limit(1);
  return open(row?.text ?? null) ?? "";
}

export async function endMeeting(id: number) {
  await getDb()
    .update(meetings)
    .set({ endedAt: new Date() })
    .where(eq(meetings.id, id));
}

/** 회의 끝 요약(MYH-266)을 남긴다(암호화). null 이면 지운다 */
export async function saveMeetingSummary(id: number, summary: string | null) {
  await getDb()
    .update(meetings)
    .set({ summary: summary === null ? null : encryptText(summary) })
    .where(eq(meetings.id, id));
}

/** AI 가 쓴 회의록(MYH-287)을 남긴다(암호화) */
export async function saveMeetingMinutes(id: number, minutes: string) {
  await getDb()
    .update(meetings)
    .set({ minutes: encryptText(minutes) })
    .where(eq(meetings.id, id));
}

/** 오픈클로에 맡긴 결과(MYH-268)를 남긴다(암호화) */
export async function saveMeetingHandoff(id: number, reply: string) {
  await getDb()
    .update(meetings)
    .set({ handoff: encryptText(reply) })
    .where(eq(meetings.id, id));
}

/** 사람이 제목을 고친다. 그 뒤로는 AI 가 제목을 짓지 않는다(MYH-278) */
export async function renameMeeting(id: number, title: string) {
  await getDb()
    .update(meetings)
    .set({ title: encryptText(title.trim().slice(0, 200)), titleByUser: true })
    .where(eq(meetings.id, id));
}

/**
 * AI 가 지은 제목(MYH-278). 사람이 정한 제목이면 그대로 둔다. force(「제목 다시 만들기」)면
 * 사람이 정한 제목도 바꾸고 다시 AI 제목으로 돌린다
 */
export async function setAiMeetingTitle(id: number, title: string, force = false) {
  await getDb()
    .update(meetings)
    .set({ title: encryptText(title.trim().slice(0, 200)), titleByUser: false })
    .where(force ? eq(meetings.id, id) : and(eq(meetings.id, id), eq(meetings.titleByUser, false)));
}

/**
 * 회의를 마감한다(MYH-294). 대본의 지난 단계(처음 · 다시 받아쓴 것 · 다듬은 것 · 고친 것)는
 * 지우고 지금 대본 · 요약 · 회의록만 남긴다. 녹음 파일과 다듬기 요청은 남긴다 - 녹음으로
 * 다시 받아쓰면 마감이 풀리고 요청대로 다시 만든다
 */
export async function closeMeeting(id: number) {
  await getDb().transaction(async (tx) => {
    await tx.delete(meetingTranscripts).where(eq(meetingTranscripts.meetingId, id));
    await tx.update(meetings).set({ closedAt: new Date() }).where(eq(meetings.id, id));
  });
}

/** 마감을 푼다(MYH-294). 지운 단계는 돌아오지 않는다 */
export async function reopenMeeting(id: number) {
  await getDb().update(meetings).set({ closedAt: null }).where(eq(meetings.id, id));
}

/** 마감한 회의인가. 없는 회의도 true - 고치지 못하게 */
export async function isMeetingClosed(id: number) {
  if (!Number.isSafeInteger(id)) return true;
  const [row] = await getDb().select({ closedAt: meetings.closedAt }).from(meetings).where(eq(meetings.id, id)).limit(1);
  return !row || row.closedAt !== null;
}

export async function removeMeeting(id: number) {
  await getDb().delete(meetings).where(eq(meetings.id, id));
}

/** 최근 회의부터. 요약은 목록의 미리보기로(MYH-294) */
export async function listMeetings() {
  const rows = await getDb()
    .select({
      id: meetings.id,
      title: meetings.title,
      startedAt: meetings.startedAt,
      endedAt: meetings.endedAt,
      source: meetings.source,
      job: meetings.job,
      jobAt: meetings.jobAt,
      jobError: meetings.jobError,
      closedAt: meetings.closedAt,
      summary: meetings.summary,
      // API(/api/v1/meetings)가 돌려준다
      chunks: sql<number>`(select count(*)::int from ${meetingChunks} where ${meetingChunks.meetingId} = ${meetings.id})`,
    })
    .from(meetings)
    .orderBy(desc(meetings.startedAt))
    .limit(100);
  return rows.map((r) => ({
    ...r,
    title: open(r.title) ?? "열 수 없음",
    summary: open(r.summary),
    hasSummary: r.summary !== null,
  }));
}

/** 회의 하나와 대본(조각 차례대로). 없으면 null */
export async function getMeeting(id: number) {
  const db = getDb();
  const [row] = await db.select().from(meetings).where(eq(meetings.id, id)).limit(1);
  if (!row) return null;
  const chunks = await db
    .select()
    .from(meetingChunks)
    .where(eq(meetingChunks.meetingId, id))
    .orderBy(asc(meetingChunks.seq));
  return {
    ...row,
    title: open(row.title) ?? "열 수 없음",
    summary: open(row.summary),
    handoff: open(row.handoff),
    minutes: open(row.minutes),
    participants: open(row.participants) ?? "",
    glossary: open(row.glossary) ?? "",
    chunks: chunks.map((c) => ({ seq: c.seq, text: open(c.text) ?? "", at: c.createdAt })),
  };
}

/**
 * 대본의 단계(MYH-287). 처음(회의 중 30초씩) → 다시 받아쓴 것(전체 녹음) → 다듬은 것(오픈클로)
 * → 내가 고친 것.
 * 대본(meeting_chunks)은 늘 마지막 것이고, 단계마다 그때의 대본을 따로 남겨 비교한다
 */
export const TRANSCRIPT_KINDS = ["live", "relisten", "polish", "edit"] as const;
export type TranscriptKind = (typeof TRANSCRIPT_KINDS)[number];

type SavedLine = { text: string; at: string };

/** 지금 대본을 그 단계로 남긴다. 같은 단계가 있으면 바꾼다 */
export async function saveTranscript(meetingId: number, kind: TranscriptKind) {
  const db = getDb();
  const rows = await db
    .select()
    .from(meetingChunks)
    .where(eq(meetingChunks.meetingId, meetingId))
    .orderBy(asc(meetingChunks.seq));
  const lines: SavedLine[] = rows.map((c) => ({ text: open(c.text) ?? "", at: c.createdAt.toISOString() }));
  const body = encryptText(JSON.stringify(lines));
  await db
    .insert(meetingTranscripts)
    .values({ meetingId, kind, lines: body })
    .onConflictDoUpdate({
      target: [meetingTranscripts.meetingId, meetingTranscripts.kind],
      set: { lines: body, createdAt: new Date() },
    });
}

/** 처음 대본이 아직 없으면 지금 대본을 처음 것으로 남긴다(대본을 바꾸기 전에 부른다) */
export async function keepFirstTranscript(meetingId: number) {
  const [has] = await getDb()
    .select({ id: meetingTranscripts.id })
    .from(meetingTranscripts)
    .where(and(eq(meetingTranscripts.meetingId, meetingId), eq(meetingTranscripts.kind, "live")))
    .limit(1);
  if (!has) await saveTranscript(meetingId, "live");
}

/** 남겨 둔 단계들(차례대로). 대본은 열어서 준다 */
export async function listTranscripts(meetingId: number) {
  const rows = await getDb()
    .select()
    .from(meetingTranscripts)
    .where(eq(meetingTranscripts.meetingId, meetingId));
  return rows
    .map((r) => {
      let lines: { text: string; at: Date }[] = [];
      try {
        lines = (JSON.parse(open(r.lines) ?? "[]") as SavedLine[]).map((l) => ({ text: l.text, at: new Date(l.at) }));
      } catch {
        lines = [];
      }
      return { kind: r.kind as TranscriptKind, savedAt: r.createdAt, lines };
    })
    .filter((t) => TRANSCRIPT_KINDS.includes(t.kind))
    .sort((a, b) => TRANSCRIPT_KINDS.indexOf(a.kind) - TRANSCRIPT_KINDS.indexOf(b.kind));
}

/**
 * 다듬기 요청(MYH-293). 사람이 대본 · 요약 · 회의록을 「이렇게 고쳐 줘」 라고 한 글을 기억한다.
 * AI 가 그것을 다시 만들 때도 읽어 지킨다
 */
export const REQUEST_TARGETS = ["transcript", "summary", "minutes"] as const;
export type RequestTarget = (typeof REQUEST_TARGETS)[number];

export function isRequestTarget(value: unknown): value is RequestTarget {
  return REQUEST_TARGETS.includes(value as RequestTarget);
}

/** 한 요청의 길이 · 한 대상에 기억하는 수 */
export const MAX_REQUEST_CHARS = 1000;
export const MAX_REQUESTS = 20;

export async function addMeetingRequest(meetingId: number, target: RequestTarget, prompt: string) {
  await getDb()
    .insert(meetingRequests)
    .values({ meetingId, target, prompt: encryptText(prompt.trim().slice(0, MAX_REQUEST_CHARS)) });
}

/** 그 회의의 요청들(오래된 것부터). target 을 주면 그것만 */
export async function listMeetingRequests(meetingId: number, target?: RequestTarget) {
  const rows = await getDb()
    .select()
    .from(meetingRequests)
    .where(
      target
        ? and(eq(meetingRequests.meetingId, meetingId), eq(meetingRequests.target, target))
        : eq(meetingRequests.meetingId, meetingId),
    )
    .orderBy(asc(meetingRequests.id));
  return rows
    .map((r) => ({ id: r.id, target: r.target as RequestTarget, prompt: open(r.prompt) ?? "", at: r.createdAt }))
    .filter((r) => r.prompt && isRequestTarget(r.target));
}

/** AI 에 넘길 요청 글들(최근 MAX_REQUESTS 개, 오래된 것부터) */
export async function requestPrompts(meetingId: number, target: RequestTarget) {
  return (await listMeetingRequests(meetingId, target)).slice(-MAX_REQUESTS).map((r) => r.prompt);
}

export async function removeMeetingRequest(meetingId: number, id: number) {
  await getDb()
    .delete(meetingRequests)
    .where(and(eq(meetingRequests.meetingId, meetingId), eq(meetingRequests.id, id)));
}
