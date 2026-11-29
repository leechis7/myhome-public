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
  summarizeMeeting,
  titleMeeting,
  writeMinutes,
} from "@/lib/ai/meeting-summary";
import { transcribeAudio } from "@/lib/ai/transcribe";
import { splitTranscript, transcribeFile } from "@/lib/ai/transcribe-file";
import {
  addMeetingChunk,
  createMeeting,
  endMeeting,
  getMeeting,
  previousChunkText,
  saveMeetingHandoff,
  saveMeetingMinutes,
  saveMeetingSummary,
  removeMeeting,
  renameMeeting,
  replaceMeetingChunks,
  setAiMeetingTitle,
  setRelistening,
  updateMeetingChunkTexts,
  deleteMeetingChunks,
  keepFirstTranscript,
  saveTranscript,
} from "@/lib/my-space/meetings";
import {
  dropMeetingAudio,
  groupChunks,
  keepChunkAudio,
  listChunkAudio,
  pcmOf,
  readChunkAudio,
  wavOf,
} from "@/lib/my-space/meeting-audio";
import { requireAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import { meetingAiOn, meetingPolishOn, meetingRelistenOn, siteAi, siteConfig } from "@/lib/site/settings";
import { askOpenClaw } from "@/lib/ai/openclaw";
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
  if (!(await siteConfig()).geminiApiKey) return "받아쓰기는 Gemini 가 합니다. 환경설정 › AI 사용 에 Gemini 키를 넣어 주세요.";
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
  const key = config.geminiApiKey!;
  const bytes = Buffer.from(await audio.arrayBuffer());
  // 끝나면 전체 녹음으로 다시 받아쓴다면 소리를 둔다(MYH-287). 받아쓰기가 실패해도 남는다
  if (await meetingRelistenOn()) {
    const pcm = pcmOf(bytes);
    const at = Number(formData.get("at"));
    if (pcm) {
      await keepChunkAudio(meetingId, seq, Number.isFinite(at) ? at : 0, pcm).catch((e) =>
        console.warn(`[meetings] 소리를 두지 못함 ${meetingId}/${seq}`, e),
      );
    }
  }
  try {
    const data = bytes.toString("base64");
    // 앞 조각 · 용어집을 같이 넘긴다(MYH-287). 앞 조각이 아직 받아쓰는 중이면 그 앞 것
    const before = await previousChunkText(meetingId, seq);
    const text = await transcribeAudio({ type: "audio/wav", data }, key, {
      before,
      glossary: config.meetingGlossary ?? "",
    });
    if (text) await addMeetingChunk(meetingId, seq, text);
    // 「비서야 …」(MYH-267): 그 자리에서 시킨 일을 카드로. 실패해도 받아쓰기는 그대로
    let command: string | undefined;
    const words = readWakeWords(config.meetingWakeWords);
    const access = callsAssistant(text, words) ? await siteAi() : null;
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
  const access = await siteAi();
  if (!access) return { error: "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  try {
    const { title, summary } = await summarizeMeeting(
      transcript,
      { day: dayFmt.format(meeting.startedAt), title: meeting.title },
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
  return summarize(id);
}

/** 회의록을 써서 남긴다(MYH-287. 관리자 확인은 부르는 쪽이 한다) */
async function minutes(id: number): Promise<{ ok?: true; error?: string }> {
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  const transcript = meeting.chunks.map((c) => c.text).join("\n");
  if (!transcript.trim()) return { error: "받아쓴 말이 없어 회의록을 쓸 수 없습니다." };
  const access = await siteAi();
  if (!access) return { error: "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  try {
    const text = await writeMinutes(
      transcript,
      { when: whenOf(meeting.startedAt, meeting.endedAt, meeting.source), title: meeting.title },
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
  return minutes(id);
}

const TITLE_MISS = {
  quota: "AI 사용 한도를 넘었습니다. 잠시 뒤 다시 눌러 주세요.",
  slow: "제목을 짓는 데 너무 오래 걸렸습니다.",
  error: "제목을 짓지 못했습니다.",
} as const;

/**
 * 「제목 다시 만들기」(MYH-278). 요약이 있으면 요약으로, 없으면 대본으로 짓는다.
 * 사람이 고친 제목도 바꾼다 - 누른 것이 AI 에 맡기겠다는 뜻이다
 */
export async function retitleMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  const text = meeting.summary?.trim() || meeting.chunks.map((c) => c.text).join("\n");
  if (!text.trim()) return { error: "받아쓴 말이 없어 제목을 지을 수 없습니다." };
  const access = await siteAi();
  if (!access) return { error: "쓸 AI 엔진이 없습니다. 환경설정 › AI 사용 에서 켜 주세요." };
  try {
    const title = await titleMeeting(text, dayFmt.format(meeting.startedAt), access);
    if (!title) return { error: TITLE_MISS.error };
    await setAiMeetingTitle(id, title, true);
    revalidatePath(BACK);
    revalidatePath(`${BACK}/${id}`);
    return { ok: true };
  } catch (e) {
    return { error: TITLE_MISS[missOf(e)] };
  }
}

/** 회의를 끝내고 요약까지 만든다. 요약이 안 돼도 회의는 끝난다 */
export async function endMeetingAction(id: number) {
  await requireAdmin();
  if (!Number.isInteger(id)) return;
  await endMeeting(id);
  const kept = (await meetingRelistenOn()) ? await listChunkAudio(id) : [];
  const claw = (await meetingPolishOn()) ? await clawOf() : null;
  if (kept.length > 0 || claw) {
    // 대본을 정리하고(전체 녹음으로 다시 받아쓰기 · 오픈클로 다듬기, 몇 분) 그것으로
    // 요약 · 회의록을 쓴다(MYH-287). 그동안 회의 화면은 기다리라고 보인다
    await setRelistening(id, true);
    after(async () => {
      try {
        if (kept.length > 0) {
          await relisten(id, kept).catch((e) =>
            console.warn(`[meetings] 다시 받아쓰기 실패 ${id} - 회의 중 받아쓴 대본을 그대로 쓴다`, e),
          );
        }
        if (claw) {
          await polish(id, claw).catch((e) => console.warn(`[meetings] 대본 다듬기 실패 ${id}`, e));
        }
      } finally {
        // 녹음 파일은 남긴다 - 회의 화면에서 지운다
        await setRelistening(id, false);
      }
      await summarize(id);
      await minutes(id);
      revalidatePath(BACK);
      revalidatePath(`${BACK}/${id}`);
    });
  } else {
    await summarize(id);
    // 회의록은 길어 몇십 초 더 걸린다 - 기다리지 않고 뒤에서 쓴다(MYH-287)
    after(() => minutes(id).then(() => {}));
  }
  revalidatePath(BACK);
  revalidatePath(`${BACK}/${id}`);
}

/** 환경설정의 오픈클로(작은 일 에이전트). 없으면 null */
async function clawOf() {
  const claw = (await siteAi())?.find((a) => a.engine === "openclaw");
  return claw && claw.engine === "openclaw" ? claw : null;
}

/**
 * 오픈클로가 대본을 다듬는다(MYH-287). 잘못 알아들은 말만 바로잡고, 줄 번호로 받아
 * 조각의 때를 지킨다. 바뀐 줄 수를 돌려준다
 */
async function polish(id: number, claw: NonNullable<Awaited<ReturnType<typeof clawOf>>>) {
  const meeting = await getMeeting(id);
  if (!meeting) return 0;
  const glossary = (await siteConfig()).meetingGlossary ?? "";
  let changed = 0;
  await keepFirstTranscript(id);
  for (const batch of polishBatches(meeting.chunks)) {
    const reply = await askOpenClaw(polishPrompt(batch, { glossary, title: meeting.title }), claw, {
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
 * 회의 화면의 「오픈클로로 대본 다듬기」(MYH-287). 다듬은 뒤 요약 · 회의록은 그대로다 -
 * 다시 만들기를 누르면 새 대본으로 쓴다
 */
export async function polishMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  if (meeting.chunks.length === 0) return { error: "받아쓴 말이 없습니다." };
  const claw = await clawOf();
  if (!claw) return { error: "오픈클로가 연결돼 있지 않습니다. 환경설정 › AI 사용 › 오픈클로 를 확인하세요." };
  try {
    const changed = await polish(id, claw);
    revalidatePath(`${BACK}/${id}`);
    return changed > 0 ? { ok: true } : { error: "오픈클로가 고칠 곳을 찾지 못했습니다." };
  } catch (e) {
    return { error: missOf(e) === "slow" ? "오픈클로가 5분 안에 끝내지 못했습니다." : "오픈클로에 맡기지 못했습니다." };
  }
}

/**
 * 회의 동안 둔 소리를 9분씩 묶어 다시 받아쓰고 대본을 바꾼다(MYH-287). 30초 조각보다
 * 앞뒤 흐름 · 말한 사람을 잘 잡는다. 녹음 끊김 표시는 그 자리에 남긴다. 받아쓴 것이 없으면
 * 대본을 건드리지 않는다
 */
async function relisten(id: number, kept: Awaited<ReturnType<typeof listChunkAudio>>) {
  const meeting = await getMeeting(id);
  if (!meeting) return;
  const config = await siteConfig();
  const key = config.geminiApiKey;
  if (!key) return;
  const start = meeting.startedAt.getTime();
  const lines: { text: string; at: Date }[] = [];
  let before = "";
  for (const group of groupChunks(kept)) {
    const pcm = Buffer.concat(await Promise.all(group.items.map((c) => readChunkAudio(id, c.name))));
    const text = await transcribeFile(wavOf(pcm), "audio/wav", key, {
      glossary: config.meetingGlossary ?? "",
      before,
    });
    const at = new Date(start + group.at);
    for (const part of splitTranscript(text)) lines.push({ text: part, at });
    if (text.trim()) before = text;
  }
  if (lines.length === 0) return;
  for (const c of meeting.chunks) if (c.text.startsWith("[녹음 끊김")) lines.push({ text: c.text, at: c.at });
  lines.sort((a, b) => a.at.getTime() - b.at.getTime());
  // 처음 대본을 남기고 바꾼 뒤, 바꾼 것도 남긴다 - 회의 화면에서 비교한다
  await keepFirstTranscript(id);
  await replaceMeetingChunks(id, lines);
  await saveTranscript(id, "relisten");
}

/**
 * 회의를 오픈클로에 맡긴다(MYH-268). 대화창 에이전트(main - 도구가 있다)에 요약 ·
 * 대본을 보내고 답을 회의에 남긴다. 다른 사람에게 닿는 일은 초안만 쓰게 한다
 */
export async function handOffMeetingAction(id: number): Promise<{ ok?: true; error?: string }> {
  await requireAdmin();
  if (!(await meetingAiOn())) return { error: "환경설정 › AI 사용 › 회의 받아쓰기 를 켜 주세요." };
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) return { error: "없는 회의입니다." };
  const transcript = meeting.chunks.map((c) => c.text).join("\n");
  if (!transcript.trim()) return { error: "받아쓴 말이 없습니다." };
  const claw = (await siteAi({ chat: true }))?.find((a) => a.engine === "openclaw");
  if (!claw || claw.engine !== "openclaw") {
    return { error: "오픈클로가 연결돼 있지 않습니다. 환경설정 › AI 사용 › 오픈클로 를 확인하세요." };
  }
  try {
    const reply = await chatOpenClaw(
      [
        {
          role: "user",
          content: handoffPrompt(transcript, meeting.summary, dayFmt.format(meeting.startedAt), meeting.title),
        },
      ],
      claw,
      { timeoutMs: 300_000 },
    );
    if (!reply.trim()) return { error: "오픈클로가 답하지 않았습니다." };
    await saveMeetingHandoff(id, reply.trim());
    revalidatePath(`${BACK}/${id}`);
    return { ok: true };
  } catch (e) {
    return { error: missOf(e) === "slow" ? "오픈클로가 5분 안에 끝내지 못했습니다." : "오픈클로에 맡기지 못했습니다." };
  }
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
 * 소리는 받아쓰고 나면 버린다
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
  const key = (await siteConfig()).geminiApiKey!;
  after(async () => {
    try {
      const text = await transcribeFile(bytes, type, key, { glossary: (await siteConfig()).meetingGlossary ?? "" });
      const parts = splitTranscript(text);
      for (const [i, part] of parts.entries()) await addMeetingChunk(id, i, part);
      await endMeeting(id);
      if (parts.length) {
        await summarize(id);
        await minutes(id);
      }
    } catch (e) {
      console.warn(`[meetings] 녹음 파일 받아쓰기 실패 ${id}`, e);
      await saveMeetingSummary(id, "받아쓰지 못했습니다. 파일을 다시 올려 주세요.");
      await endMeeting(id);
    }
    revalidatePath(BACK);
    revalidatePath(`${BACK}/${id}`);
  });
  revalidatePath(BACK);
  return { id };
}

export async function renameMeetingAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  const title = String(formData.get("title") ?? "").trim();
  if (Number.isInteger(id) && title) await renameMeeting(id, title);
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
  if (meeting.relistening) return { error: "대본을 정리하는 중입니다. 끝난 뒤 고쳐 주세요." };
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

/** 회의에 남겨 둔 녹음 파일만 지운다. 받아쓴 글 · 요약 · 회의록은 그대로 */
export async function deleteMeetingAudioAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id) && id > 0) await dropMeetingAudio(id);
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
