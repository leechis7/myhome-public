"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { missOf } from "@/lib/ai/gemini";
import { chatOpenClaw } from "@/lib/ai/openclaw";
import {
  callsAssistant,
  handoffPrompt,
  meetingCommand,
  readWakeWords,
  refineText,
  summarizeMeeting,
  titleMeeting,
  writeMinutes,
} from "@/lib/ai/meeting-summary";
import { splitTranscript } from "@/lib/ai/transcribe-file";
import { listenClip, listenLong } from "@/lib/ai/listen";
import { decodeAudio, NoFfmpeg } from "@/lib/ai/decode-audio";
import {
  addMeetingChunk,
  createMeeting,
  endMeeting,
  closeMeeting,
  getMeeting,
  isMeetingClosed,
  reopenMeeting,
  previousChunkText,
  saveMeetingHandoff,
  saveMeetingMinutes,
  saveMeetingSummary,
  removeMeeting,
  renameMeeting,
  replaceMeetingChunks,
  setAiMeetingTitle,
  claimJob,
  finishJob,
  clearJobError,
  saveMeetingNotes,
  meetingTerms,
  MAX_NOTES_CHARS,
  updateMeetingChunkTexts,
  deleteMeetingChunks,
  keepFirstTranscript,
  saveTranscript,
  addMeetingRequest,
  isRequestTarget,
  MAX_REQUEST_CHARS,
  removeMeetingRequest,
  requestPrompts,
} from "@/lib/my-space/meetings";
import {
  dropMeetingAudio,
  groupChunks,
  keepChunkAudio,
  listChunkAudio,
  spreadTimes,
  pcmOf,
  readChunkAudio,
  wavOf,
} from "@/lib/my-space/meeting-audio";
import { activeJob, mergeGlossary, type JobKind } from "@/lib/my-space/meeting-job";
import { requireAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import { meetingAiOn, meetingPolishOn, meetingKeepAudioOn, siteAi, siteConfig, siteListen } from "@/lib/site/settings";
import { askAi, type AiAccess } from "@/lib/ai";
import { parsePolished, polishBatches, polishPrompt } from "@/lib/ai/meeting-polish";

/**
 * 회의 받아쓰기(MYH-265). 화면(components/admin/MeetingRecorder.tsx)이 30초씩
 * 녹음한 WAV 를 보내면 Gemini 로 받아써 조각으로 남긴다.
 */

const BACK = "/admin/ai/meetings";
/** 16kHz · 16비트 · 한 소리길 30초면 1MB 안팎. 넉넉히 */
const MAX_BYTES = 4 * 1024 * 1024;

const MISS = {
  quota: "AI 사용 한도를 넘었습니다. 잠시 뒤 다음 조각부터 다시 받아씁니다.",
  slow: "받아쓰기가 너무 오래 걸렸습니다.",
  error: "받아쓰지 못했습니다.",
} as const;

const SUMMARY_MISS = {
  quota: "AI 사용 한도를 넘었습니다. 잠시 뒤 「요약 다시 만들기」 를 눌러 주세요.",
  slow: "요약이 너무 오래 걸렸습니다. 「요약 다시 만들기」 를 눌러 주세요.",
  error: "요약하지 못했습니다. 「요약 다시 만들기」 를 눌러 주세요.",
} as const;

const MINUTES_MISS = {
  quota: "AI 사용 한도를 넘었습니다. 잠시 뒤 「회의록 다시 만들기」 를 눌러 주세요.",
  slow: "회의록을 쓰는 데 너무 오래 걸렸습니다. 「회의록 다시 만들기」 를 눌러 주세요.",
  error: "회의록을 쓰지 못했습니다. 「회의록 다시 만들기」 를 눌러 주세요.",
} as const;

/** 회의록의 일시: 2026-11-28 14:00 ~ 15:10 */
const stampFmt = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function whenOf(startedAt: Date, endedAt: Date | null, source: string) {
  const start = stampFmt.format(startedAt);
  // 올린 파일은 올린 때일 뿐 회의 시각이 아니다
  if (source === "file") return start.slice(0, 10);
  return endedAt ? `${start} ~ ${stampFmt.format(endedAt).slice(11)}` : start;
}

const dayFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
});

async function ready() {
  if (!hasSecretKey()) return "회의를 암호화할 열쇠(SECRETS_KEY)가 없습니다.";
  if (!(await meetingAiOn())) return "환경설정 › AI 사용 › 회의 받아쓰기 를 켜 주세요.";
  if (!(await siteListen())) return "받아쓰기 엔진이 없습니다. 환경설정 › AI 사용 에 Gemini 나 OpenAI 키를 넣어 주세요.";
  return null;
}

export async function startMeetingAction(): Promise<{ id?: number; error?: string }> {
  await requireAdmin();
  const error = await ready();
  if (error) return { error };
  const id = await createMeeting();
  revalidatePath(BACK);
  return { id };
}

export async function transcribeChunkAction(
  formData: FormData,
): Promise<{ text?: string; command?: string; error?: string }> {
  await requireAdmin();
  const error = await ready();
  if (error) return { error };
  const meetingId = Number(formData.get("meetingId"));
  const seq = Number(formData.get("seq"));
  const audio = formData.get("audio");
  if (!Number.isInteger(meetingId) || !Number.isInteger(seq) || seq < 0) return { error: "꼴이 틀립니다." };
  if (!(audio instanceof File) || audio.size === 0 || audio.size > MAX_BYTES || audio.type !== "audio/wav") {
    return { error: "녹음 조각이 맞지 않습니다." };
  }
  const config = await siteConfig();
  const listen = (await siteListen())!;
  const bytes = Buffer.from(await audio.arrayBuffer());
  // 녹음 파일을 남기는 설정이면 소리를 둔다(MYH-287). 받아쓰기가 실패해도 남는다
  if (await meetingKeepAudioOn()) {
    const pcm = pcmOf(bytes);
    const at = Number(formData.get("at"));
    if (pcm) {
      await keepChunkAudio(meetingId, seq, Number.isFinite(at) ? at : 0, pcm).catch((e) =>
        console.warn(`[meetings] 소리를 두지 못함 ${meetingId}/${seq}`, e),
      );
    }
  }
  // 조용한 조각(MYH-294): 녹음 파일에 빈틈이 생기지 않게 소리만 두고 받아쓰지 않는다
  if (formData.get("silent") === "1") return {};
  try {
    // 앞 조각 · 용어집을 같이 넘긴다(MYH-287). 앞 조각이 아직 받아쓰는 중이면 그 앞 것
    // 회의마다 적은 용어집 · 참석자(MYH-294)도 더한다
    const [before, terms] = await Promise.all([previousChunkText(meetingId, seq), meetingTerms(meetingId)]);
    const text = await listenClip({ type: "audio/wav", bytes }, listen, {
      before,
      glossary: mergeGlossary(config.meetingGlossary, terms),
    });
    if (text) await addMeetingChunk(meetingId, seq, text);
    // 「비서야 …」(MYH-267): 그 자리에서 시킨 일을 카드로. 실패해도 받아쓰기는 그대로
    let command: string | undefined;
    const words = readWakeWords(config.meetingWakeWords);
    const access = callsAssistant(text, words) ? await siteAi({ task: "meeting" }) : null;
    if (access) {
      command = await meetingCommand(
        text,
        before,
        dayFmt.format(new Date()),
        access,
        words[0],
      ).catch(() => undefined);
    }
    return { text, command };
  } catch (e) {
    return { error: MISS[missOf(e)] };
  }
}

/** 녹음 시작부터 ms → 「12:30」 */
function clockOf(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 녹음이 끊긴 구간을 대본에 남긴다(MYH-286). 휴대폰 화면이 꺼지면 브라우저가
 * 마이크를 멈추기도 한다(아이폰). 빠진 줄 모르고 요약하지 않게 그 자리에 적어 둔다.
 * from · to 는 녹음 시작부터의 ms
 */
export async function markGapAction(
  meetingId: number,
  seq: number,
  from: number,
  to: number,
): Promise<{ text?: string }> {
  await requireAdmin();
  if (![meetingId, seq, from, to].every(Number.isInteger) || seq < 0 || from < 0 || to <= from) return {};
  const text = `[녹음 끊김 ${clockOf(from)}–${clockOf(to)}]`;
  if (hasSecretKey()) await addMeetingChunk(meetingId, seq, text);
  return { text };
}

/** 요약을 만들어 남긴다(관리자 확인은 부르는 쪽이 한다) */
async function summarize(id: number): Promise<{ ok?: true; error?: string }> {
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  const transcript = meeting.chunks.map((c) => c.text).join("\n");
  if (!transcript.trim()) return { error: "받아쓴 말이 없어 요약할 것이 없습니다." };
  const access = await siteAi({ task: "meeting" });
  if (!access) return { error: "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  try {
    // 사람이 다듬어 달라고 한 요청을 기억해 두었으면 다시 만들 때도 지킨다(MYH-293)
    const { title, summary } = await summarizeMeeting(
      transcript,
      {
        day: dayFmt.format(meeting.startedAt),
        title: meeting.title,
        requests: await requestPrompts(id, "summary"),
        participants: meeting.participants,
        glossary: meeting.glossary,
      },
      access,
    );
    await saveMeetingSummary(id, summary);
    // 제목도 AI 가 짓는다(MYH-278). 사람이 고친 제목은 setAiMeetingTitle 이 건너뛴다
    if (title) await setAiMeetingTitle(id, title);
    revalidatePath(BACK);
    revalidatePath(`${BACK}/${id}`);
    return { ok: true };
  } catch (e) {
    return { error: SUMMARY_MISS[missOf(e)] };
  }
}

/**
 * 대본으로 요약 · 결정 · 할 일을 쓴다(MYH-266). 회의를 끝낼 때 부르고, 회의 화면의
 * 「요약 다시 만들기」 도 부른다. 엔진은 환경설정의 차례(작은 일 에이전트)
 */
export async function summarizeMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const why = await cannotEdit(id);
  if (why) return { error: why };
  return runJob(id, "summary", async () => (await summarize(id)).error);
}

/** 회의록을 써서 남긴다(MYH-287. 관리자 확인은 부르는 쪽이 한다) */
async function minutes(id: number): Promise<{ ok?: true; error?: string }> {
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  const transcript = meeting.chunks.map((c) => c.text).join("\n");
  if (!transcript.trim()) return { error: "받아쓴 말이 없어 회의록을 쓸 수 없습니다." };
  const access = await siteAi({ task: "meeting" });
  if (!access) return { error: "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  try {
    const text = await writeMinutes(
      transcript,
      {
        when: whenOf(meeting.startedAt, meeting.endedAt, meeting.source),
        title: meeting.title,
        requests: await requestPrompts(id, "minutes"),
        participants: meeting.participants,
        glossary: meeting.glossary,
      },
      access,
    );
    if (!text) return { error: MINUTES_MISS.error };
    await saveMeetingMinutes(id, text);
    revalidatePath(`${BACK}/${id}`);
    return { ok: true };
  } catch (e) {
    return { error: MINUTES_MISS[missOf(e)] };
  }
}

/**
 * 대본으로 정식 회의록을 쓴다(MYH-287). 회의를 끝내면 요약 뒤에 저절로 쓰고, 회의
 * 화면의 「회의록 (다시) 만들기」 도 부른다
 */
export async function writeMinutesAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const why = await cannotEdit(id);
  if (why) return { error: why };
  return runJob(id, "minutes", async () => (await minutes(id)).error);
}

const TITLE_MISS = {
  quota: "AI 사용 한도를 넘어 제목을 짓지 못했습니다. 잠시 뒤 다시 해 주세요.",
  slow: "제목을 짓는 데 너무 오래 걸렸습니다.",
  error: "제목을 짓지 못했습니다.",
} as const;

/**
 * 「제목 다시 만들기」(MYH-278). 요약이 있으면 요약으로, 없으면 대본으로 짓는다.
 * 사람이 고친 제목도 바꾼다 - 누른 것이 AI 에 맡기겠다는 뜻이다
 */
export async function retitleMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const why = await cannotEdit(id);
  if (why) return { error: why };
  const access = await siteAi({ task: "meeting" });
  if (!access) return { error: NO_ENGINE };
  return runJob(id, "title", async () => {
    const meeting = await getMeeting(id);
    if (!meeting) return null;
    const text = meeting.summary?.trim() || meeting.chunks.map((c) => c.text).join("\n");
    try {
      const title = await titleMeeting(text, dayFmt.format(meeting.startedAt), access);
      if (!title) return TITLE_MISS.error;
      await setAiMeetingTitle(id, title, true);
      return null;
    } catch (e) {
      return TITLE_MISS[missOf(e)];
    }
  });
}

/** 회의를 끝내고 요약까지 만든다. 요약이 안 돼도 회의는 끝난다 */
export async function endMeetingAction(id: number) {
  await requireAdmin();
  if (!Number.isInteger(id)) return;
  await endMeeting(id);
  const meeting = await getMeeting(id);
  // 받아쓴 말이 없으면(마이크를 못 썼다 등) 정리할 것도 없다
  if (meeting && meeting.chunks.length > 0) {
    // 전체 녹음으로 다시 받아쓰기는 저절로 하지 않는다 - 회의 화면의 버튼으로 필요할 때만(MYH-294).
    // (켜 두었으면) 대본을 AI 로 다듬고 요약 · 회의록을 모두 뒤에서 쓴다 - 회의 화면이 기다리라고 보인다
    const polisher = (await meetingPolishOn()) ? await siteAi({ task: "polish" }) : null;
    await runJob(id, "wrapup", async () => {
      if (polisher) await polish(id, polisher).catch((e) => console.warn(`[meetings] 대본 다듬기 실패 ${id}`, e));
      return joinErrors((await summarize(id)).error, (await minutes(id)).error);
    });
  }
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/**
 * 남긴 녹음으로 대본을 다시 받아쓴다(MYH-294). 끝날 때 저절로 하지 않고, 회의 중 30초
 * 조각에서 말이 통째로 빠졌을 때 회의 화면의 버튼으로 한다. 몇 분 걸려 뒤에서 하고,
 * 끝나면 (켜 두었으면) AI 로 다듬은 뒤 요약 · 회의록을 새 대본으로 다시 쓴다.
 * 그동안 회의 화면은 기다리라고 보인다
 */
export async function relistenMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  if (!meeting.endedAt) return { error: "회의가 끝난 뒤 다시 받아쓸 수 있습니다." };
  if (activeJob(meeting)) return { error: BUSY };
  if (!(await siteListen())) return { error: "받아쓰기 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  const kept = await listChunkAudio(id);
  if (kept.length === 0) return { error: "남겨 둔 녹음 파일이 없습니다." };
  const polisher = (await meetingPolishOn()) ? await siteAi({ task: "polish" }) : null;
  const r = await runJob(id, "relisten", async () => {
    const done = await relisten(id, kept).catch((e) => {
      console.warn(`[meetings] 다시 받아쓰기 실패 ${id} - 대본은 그대로 둔다`, e);
      return false;
    });
    if (!done) return "녹음으로 다시 받아쓰지 못했습니다. 대본은 그대로 두었습니다.";
    if (polisher) await polish(id, polisher).catch((e) => console.warn(`[meetings] 대본 다듬기 실패 ${id}`, e));
    return joinErrors((await summarize(id)).error, (await minutes(id)).error);
  });
  // 마감한 회의도 녹음으로 다시 받아쓰면 마감을 풀고 처음처럼 다시 만든다(MYH-294)
  if (r.ok && meeting.closedAt) await reopenMeeting(id);
  return r;
}

/**
 * AI 가 대본을 다듬는다(MYH-287). 잘못 알아들은 말만 바로잡고, 줄 번호로 받아 조각의
 * 때를 지킨다. 엔진은 환경설정의 「회의 대본 다듬기」 에 고른 것이 먼저(MYH-289).
 * 바뀐 줄 수를 돌려준다
 */
async function polish(id: number, access: AiAccess) {
  const meeting = await getMeeting(id);
  if (!meeting) return 0;
  // 환경설정의 용어집 + 이 회의의 용어집(MYH-294)
  const glossary = mergeGlossary((await siteConfig()).meetingGlossary, meeting.glossary);
  // 사람이 대본을 이렇게 고쳐 달라고 한 요청(MYH-293)
  const requests = await requestPrompts(id, "transcript");
  let changed = 0;
  await keepFirstTranscript(id);
  for (const batch of polishBatches(meeting.chunks)) {
    const prompt = polishPrompt(batch, { glossary, title: meeting.title, requests, participants: meeting.participants });
    const reply = await askAi(prompt, access, {
      timeoutMs: 300_000,
      temperature: 0.1,
    });
    const got = parsePolished(reply, batch);
    for (const line of batch) if (got.get(line.seq) === line.text) got.delete(line.seq);
    await updateMeetingChunkTexts(id, got);
    changed += got.size;
  }
  if (changed > 0) await saveTranscript(id, "polish");
  return changed;
}

/**
 * 대본 탭의 「AI에게 고쳐 달라기」 를 비워 보낼 때(MYH-287 · MYH-294). 다듬은 뒤 요약 · 회의록은 그대로다 -
 * 다시 만들기를 누르면 새 대본으로 쓴다
 */
export async function polishMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const why = await cannotEdit(id);
  if (why) return { error: why };
  const access = await siteAi({ task: "polish" });
  if (!access) return { error: NO_ENGINE };
  return runJob(id, "polish", () => polishJob(id, access));
}

/** 대본 다듬기를 뒤에서 하고 화면에 남길 말을 돌려준다(MYH-294) */
async function polishJob(id: number, access: AiAccess) {
  try {
    const changed = await polish(id, access);
    return changed > 0 ? null : "AI 가 대본에서 고칠 곳을 찾지 못했습니다.";
  } catch (e) {
    return missOf(e) === "slow"
      ? "대본을 고치지 못했습니다 - AI 가 5분 안에 끝내지 못했습니다."
      : "대본을 고치지 못했습니다 - AI 에 맡기지 못했습니다.";
  }
}

const REFINE_MISS = {
  quota: "AI 사용 한도를 넘어 고치지 못했습니다. 지시는 기억해 두었으니 잠시 뒤 「다시 만들기」 를 눌러 주세요.",
  slow: "AI 가 시간 안에 고치지 못했습니다. 지시는 기억해 두었으니 「다시 만들기」 를 눌러 주세요.",
  error: "AI 가 고치지 못했습니다. 지시는 기억해 두었으니 「다시 만들기」 를 눌러 주세요.",
} as const;

/**
 * 사람이 요청한 대로 대본 · 요약 · 회의록을 다듬는다(MYH-293). 요청은 먼저 기억해 둔다 -
 * AI 가 실패해도 남고, 나중에 「다시 만들기」 · 대본 다듬기가 읽어 지킨다.
 * 요약 · 회의록은 지금 글을 고치고(없으면 새로 쓴다), 대본은 줄 번호를 지키며 다듬는다
 */
export async function refineMeetingAction(formData: FormData): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const target = formData.get("target");
  const request = String(formData.get("request") ?? "").trim();
  if (!isRequestTarget(target)) return { error: "꼴이 틀립니다." };
  if (await isMeetingClosed(id)) return { error: CLOSED };
  if (!request) return { error: "어떻게 다듬을지 적어 주세요." };
  if (request.length > MAX_REQUEST_CHARS) return { error: `요청은 ${MAX_REQUEST_CHARS}자까지 적을 수 있습니다.` };
  const why = await cannotEdit(id);
  if (why) return { error: why };
  const access = await siteAi({ task: target === "transcript" ? "polish" : "meeting" });
  if (!access) return { error: NO_ENGINE };
  const earlier = await requestPrompts(id, target);
  // 요청은 먼저 기억한다 - AI 가 실패해도 남는다
  await addMeetingRequest(id, target, request);
  return runJob(id, `refine-${target}`, async () => {
    // 기억한 요청을 polish 가 읽는다
    if (target === "transcript") return polishJob(id, access);
    const meeting = await getMeeting(id);
    if (!meeting) return null;
    const current = target === "summary" ? meeting.summary : meeting.minutes;
    // 아직 없으면 새로 쓴다 - 기억한 요청을 읽는다
    if (!current?.trim()) return (target === "summary" ? await summarize(id) : await minutes(id)).error;
    try {
      const text = await refineText(
        target,
        current,
        meeting.chunks.map((c) => c.text).join("\n"),
        {
          request,
          earlier,
          when: whenOf(meeting.startedAt, meeting.endedAt, meeting.source),
          title: meeting.title,
          participants: meeting.participants,
          glossary: meeting.glossary,
        },
        access,
      );
      if (!text) return REFINE_MISS.error;
      if (target === "summary") await saveMeetingSummary(id, text);
      else await saveMeetingMinutes(id, text);
      return null;
    } catch (e) {
      return REFINE_MISS[missOf(e)];
    }
  });
}

/** 기억한 요청 하나를 지운다(MYH-293). 이미 다듬은 글은 그대로 - 다시 만들 때부터 빠진다 */
export async function removeMeetingRequestAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const requestId = Number(formData.get("requestId"));
  if (Number.isInteger(id) && Number.isInteger(requestId)) await removeMeetingRequest(id, requestId);
  revalidatePath(`${BACK}/${id}`);
}

/**
 * 회의 동안 둔 소리를 9분씩 묶어 다시 받아쓰고 대본을 바꾼다(MYH-287). 30초 조각보다
 * 앞뒤 흐름 · 말한 사람을 잘 잡는다. 녹음 끊김 표시는 그 자리에 남긴다. 받아쓴 것이 없으면
 * 대본을 건드리지 않는다
 */
async function relisten(id: number, kept: Awaited<ReturnType<typeof listChunkAudio>>) {
  const meeting = await getMeeting(id);
  if (!meeting) return false;
  const lines = await listenKept(id, kept, meeting.startedAt.getTime());
  if (lines.length === 0) return false;
  for (const c of meeting.chunks) if (c.text.startsWith("[녹음 끊김")) lines.push({ text: c.text, at: c.at });
  lines.sort((a, b) => a.at.getTime() - b.at.getTime());
  // 처음 대본을 남기고 바꾼 뒤, 바꾼 것도 남긴다 - 회의 화면에서 비교한다
  await keepFirstTranscript(id);
  await replaceMeetingChunks(id, lines);
  await saveTranscript(id, "relisten");
  return true;
}

/**
 * 둔 소리 조각을 9분씩 묶어 받아쓴다(MYH-287 · MYH-289). 9분 WAV 는 17MB 쯤이라 OpenAI 의
 * 25MB 제한 안이다. 앞 덩어리의 끝을 흐름으로 넘긴다. 받아쓰기 엔진이 없으면 빈 목록
 */
async function listenKept(id: number, kept: Awaited<ReturnType<typeof listChunkAudio>>, start: number) {
  const config = await siteConfig();
  const listen = await siteListen();
  const glossary = mergeGlossary(config.meetingGlossary, await meetingTerms(id));
  const lines: { text: string; at: Date }[] = [];
  if (!listen) return lines;
  let before = "";
  for (const group of groupChunks(kept)) {
    const pcms = await Promise.all(group.items.map((c) => readChunkAudio(id, c.name)));
    const text = await listenLong(wavOf(Buffer.concat(pcms)), "audio/wav", listen, {
      glossary,
      before,
    });
    // 덩어리(9분) 안에서 줄마다 시각을 나눠 단다 - 모두 덩어리 시작 때가 되지 않게(MYH-294)
    const parts = splitTranscript(text);
    const times = spreadTimes(
      parts,
      group.items.map((c, i) => ({ at: c.at, bytes: pcms[i].length })),
    );
    parts.forEach((part, i) => lines.push({ text: part, at: new Date(start + times[i]) }));
    if (text.trim()) before = text;
  }
  return lines;
}

/**
 * 회의를 오픈클로에 맡긴다(MYH-268). 대화창 에이전트(main - 도구가 있다)에 요약 ·
 * 대본을 보내고 답을 회의에 남긴다. 다른 사람에게 닿는 일은 초안만 쓰게 한다
 */
export async function handOffMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const why = await cannotEdit(id);
  if (why) return { error: why };
  if (!(await meetingAiOn())) return { error: "환경설정 › AI 사용 › 회의 받아쓰기 를 켜 주세요." };
  const claw = (await siteAi({ chat: true }))?.find((a) => a.engine === "openclaw");
  if (!claw || claw.engine !== "openclaw") {
    return { error: "오픈클로가 연결돼 있지 않습니다. 환경설정 › AI 사용 › 오픈클로 를 확인하세요." };
  }
  return runJob(id, "handoff", async () => {
    const meeting = await getMeeting(id);
    if (!meeting) return null;
    const transcript = meeting.chunks.map((c) => c.text).join("\n");
    const notes = { participants: meeting.participants, glossary: meeting.glossary };
    try {
      const reply = await chatOpenClaw(
        [
          {
            role: "user",
            content: handoffPrompt(transcript, meeting.summary, dayFmt.format(meeting.startedAt), meeting.title, notes),
          },
        ],
        claw,
        { timeoutMs: 300_000 },
      );
      if (!reply.trim()) return "오픈클로가 답하지 않았습니다.";
      await saveMeetingHandoff(id, reply.trim());
      return null;
    } catch (e) {
      return missOf(e) === "slow" ? "오픈클로가 5분 안에 끝내지 못했습니다." : "오픈클로에 맡기지 못했습니다.";
    }
  });
}

/**
 * 올린 파일을 받아쓴다(MYH-289). ffmpeg 로 1분 조각을 두고 9분씩, 없으면 통째로
 */
async function listenUpload(id: number, bytes: Buffer, type: string) {
  const meeting = await getMeeting(id);
  const start = meeting?.startedAt.getTime() ?? Date.now();
  try {
    const count = await decodeAudio(bytes, (pcm, i) => keepChunkAudio(id, i, i * 60_000, pcm));
    if (count === 0) return [];
  } catch (e) {
    if (!(e instanceof NoFfmpeg)) throw e;
    console.warn(`[meetings] ffmpeg 가 없어 파일을 통째로 받아쓴다 ${id}`);
    const listen = await siteListen();
    if (!listen) return [];
    const text = await listenLong(bytes, type, listen, { glossary: (await siteConfig()).meetingGlossary ?? "" });
    return splitTranscript(text).map((part) => ({ text: part, at: new Date(start) }));
  }
  const lines = await listenKept(id, await listChunkAudio(id), start);
  // 녹음 파일을 남기지 않는 설정이면 받아쓴 뒤 지운다
  if (!(await meetingKeepAudioOn())) await dropMeetingAudio(id);
  return lines;
}

/** 받는 녹음 파일(MYH-271). Gemini 가 읽는 꼴로 이름을 맞춘다 */
const FILE_TYPES: Record<string, string> = {
  "audio/mpeg": "audio/mp3",
  "audio/mp3": "audio/mp3",
  "audio/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/aac": "audio/aac",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/ogg": "audio/ogg",
  "audio/webm": "audio/webm",
  "audio/flac": "audio/flac",
};
/** Cloudflare 가 한 요청에 100MB 까지 넘긴다 */
const MAX_FILE_BYTES = 95 * 1024 * 1024;

/**
 * 녹음 파일을 올려 회의 하나로 받아쓴다(MYH-271). 길면 몇 분 걸려 응답을 붙잡지 않고
 * 뒤에서(after) 받아쓰고 요약까지 한다 - 회의 화면이 다 될 때까지 다시 읽는다.
 *
 * 파일은 ffmpeg 로 16kHz 1분 조각으로 풀어 암호화해 두고 9분씩 받아쓴다(MYH-289) - 회의
 * 녹음과 같은 길이라 OpenAI 25MB 제한에 걸리지 않고, 회의 화면에서 다시 듣고 지울 수 있다.
 * 「녹음 파일 남기기」(다시 받아쓰기)를 껐으면 받아쓴 뒤 소리를 지운다. ffmpeg 가 없으면
 * 예전처럼 파일을 통째로 보낸다(OpenAI 는 25MB 까지)
 */
export async function uploadRecordingAction(formData: FormData): Promise<{ id?: number; error?: string }> {
  await requireAdmin();
  const error = await ready();
  if (error) return { error };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "녹음 파일을 골라 주세요." };
  const type = FILE_TYPES[file.type] ?? (/\.m4a$/i.test(file.name) ? "audio/mp4" : null);
  if (!type) return { error: "m4a · mp3 · wav · ogg · aac · flac 녹음 파일만 받습니다." };
  if (file.size > MAX_FILE_BYTES) return { error: "95MB 까지 받습니다." };

  const bytes = Buffer.from(await file.arrayBuffer());
  const title = file.name.replace(/\.[^.]+$/, "").slice(0, 100) || undefined;
  const id = await createMeeting(title, "file");
  await runJob(id, "file", async () => {
    try {
      const lines = await listenUpload(id, bytes, type);
      if (lines.length) await replaceMeetingChunks(id, lines);
      await endMeeting(id);
      if (lines.length === 0) return "받아쓸 말이 없었습니다.";
      const polisher = (await meetingPolishOn()) ? await siteAi({ task: "polish" }) : null;
      if (polisher) await polish(id, polisher).catch((e) => console.warn(`[meetings] 대본 다듬기 실패 ${id}`, e));
      return joinErrors((await summarize(id)).error, (await minutes(id)).error);
    } catch (e) {
      console.warn(`[meetings] 녹음 파일 받아쓰기 실패 ${id}`, e);
      await endMeeting(id);
      return "녹음 파일을 받아쓰지 못했습니다. 파일을 다시 올려 주세요.";
    }
  });
  return { id };
}

export async function renameMeetingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const title = String(formData.get("title") ?? "").trim();
  if (Number.isInteger(id) && title && !(await isMeetingClosed(id))) await renameMeeting(id, title);
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/**
 * 내가 대본을 고친다(MYH-287). 줄마다 line-<번호> 로 온다. 바뀐 줄만 고치고, 비운 줄은
 * 지운다. 고치기 전 대본(처음)과 고친 것을 남긴다. 요약 · 회의록은 다시 만들기로 새로 쓴다
 */
export async function saveTranscriptEditAction(formData: FormData): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  if (activeJob(meeting)) return { error: BUSY };
  if (meeting.closedAt) return { error: CLOSED };
  const changed = new Map<number, string>();
  const removed: number[] = [];
  for (const c of meeting.chunks) {
    const value = formData.get(`line-${c.seq}`);
    if (typeof value !== "string") continue;
    const text = value.trim().slice(0, 4000);
    if (!text) removed.push(c.seq);
    else if (text !== c.text) changed.set(c.seq, text);
  }
  if (changed.size === 0 && removed.length === 0) return { ok: true };
  await keepFirstTranscript(id);
  await updateMeetingChunkTexts(id, changed);
  await deleteMeetingChunks(id, removed);
  await saveTranscript(id, "edit");
  revalidatePath(`${BACK}/${id}`);
  return { ok: true };
}

const CLOSED = "마감한 회의입니다. 「마감 풀기」 를 누른 뒤 고쳐 주세요.";
const BUSY = "AI가 이 회의의 다른 일을 하는 중입니다. 끝난 뒤 다시 해 주세요.";
const NO_ENGINE = "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요.";

/** AI 에 고치라고 맡길 수 있나(MYH-294). 안 되면 그 까닭 */
async function cannotEdit(id: number) {
  const meeting = Number.isSafeInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return "없는 회의입니다.";
  if (meeting.closedAt) return CLOSED;
  if (!meeting.endedAt) return "회의가 끝난 뒤 할 수 있습니다.";
  if (activeJob(meeting)) return BUSY;
  if (meeting.chunks.length === 0) return "받아쓴 말이 없습니다.";
  return null;
}

/** 실패한 까닭 여럿을 한 줄로. 없으면 null */
function joinErrors(...errors: (string | undefined | null)[]) {
  const list = errors.filter((e): e is string => Boolean(e));
  return list.length ? list.join(" ") : null;
}

/**
 * 오래 걸리는 AI 일을 뒤에서 한다(MYH-294). 회의에 하는 일을 적어(한 번에 하나) 화면이 상태를
 * 보이고 다 될 때까지 다시 읽는다. work 는 실패한 까닭(화면에 남긴다)이나 null 을 돌려준다.
 * 누른 사람은 기다리지 않는다 - 맡기기만 하고 돌아온다
 */
async function runJob(
  id: number,
  kind: JobKind,
  work: () => Promise<string | null | undefined>,
): Promise<{ ok?: true; error?: string }> {
  if (!(await claimJob(id, kind))) return { error: BUSY };
  after(async () => {
    let error: string | null = null;
    try {
      error = (await work()) ?? null;
    } catch (e) {
      console.warn(`[meetings] AI 일 실패 ${id} ${kind}`, e);
      error = "AI 일을 끝내지 못했습니다. 다시 해 주세요.";
    } finally {
      await finishJob(id, error).catch((e) => console.warn(`[meetings] AI 일을 끝내지 못함 ${id}`, e));
      revalidatePath(BACK);
      revalidatePath(`${BACK}/${id}`);
    }
  });
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
  return { ok: true };
}

/** 화면에 남은 AI 일의 실패 알림을 지운다(MYH-294) */
export async function clearJobErrorAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id)) await clearJobError(id);
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/**
 * 참석자 · 용어집을 적는다(MYH-294). 받아쓰기 · 대본 다듬기 · 요약 · 회의록이 읽는다 -
 * 이름 · 용어를 바로 적게. 이미 쓴 요약 · 회의록은 「다시 만들기」 를 눌러야 바뀐다
 */
export async function saveMeetingNotesAction(formData: FormData): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const participants = String(formData.get("participants") ?? "");
  const glossary = String(formData.get("glossary") ?? "");
  if (!Number.isSafeInteger(id)) return { error: "꼴이 틀립니다." };
  if (participants.length > MAX_NOTES_CHARS || glossary.length > MAX_NOTES_CHARS) {
    return { error: `${MAX_NOTES_CHARS}자까지 적을 수 있습니다.` };
  }
  if (await isMeetingClosed(id)) return { error: CLOSED };
  await saveMeetingNotes(id, { participants, glossary });
  revalidatePath(`${BACK}/${id}`);
  return { ok: true };
}

/**
 * 회의를 마감한다(MYH-294). 대본의 지난 단계를 지우고 지금 대본 · 요약 · 회의록만 남긴다.
 * 녹음 파일은 남긴다 - 「녹음으로 다시 받아쓰기」 를 누르면 마감이 풀리고 처음처럼 다시 만든다
 */
export async function closeMeetingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const meeting = Number.isSafeInteger(id) ? await getMeeting(id) : null;
  if (meeting && meeting.endedAt && !activeJob(meeting) && !meeting.closedAt) await closeMeeting(id);
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/** 마감을 푼다(MYH-294). 지운 대본 단계는 돌아오지 않는다 */
export async function reopenMeetingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id)) await reopenMeeting(id);
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/** 회의에 남겨 둔 녹음 파일만 지운다. 받아쓴 글 · 요약 · 회의록은 그대로 */
export async function deleteMeetingAudioAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id) && id > 0) await dropMeetingAudio(id);
  // 회의 화면과 회의 목록(MYH-294) 모두에서 지운다
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

export async function deleteMeetingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isInteger(id)) {
    await removeMeeting(id);
    await dropMeetingAudio(id).catch(() => {});
  }
  revalidatePath(BACK);
  redirect(BACK);
}
