import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { decryptBytes, encryptBytes } from "@/lib/security/secret-crypto";
import { secretDir } from "@/lib/uploads/storage";

/**
 * 회의 소리를 둔다(MYH-287). 환경설정에서 「녹음 파일을 남긴다」 를 켰을 때만 쓴다. 30초
 * 조각을 받는 대로 암호화해 둔다. 회의 화면 · 회의 목록의 「녹음 파일 지우기」 나 회의
 * 삭제로만 지운다. 비밀글 파일 자리(secretDir) 아래
 * meeting-audio/<회의>/ 에 둔다.
 *
 * 조각은 WAV 머리를 뗀 16비트 PCM 이다. 파일 이름이 「차례-시작ms」 라 따로 표가 없다.
 */

/** 녹음 파일(PCM 바이트)이 몇 분인가. 1분 아래도 1분 */
export function audioMinutes(bytes: number) {
  return Math.max(1, Math.ceil(bytes / (AUDIO_RATE * 2 * 60)));
}

/** 녹음 파일 크기 「42분 · 81MB」 */
export function audioLabel(bytes: number) {
  return `${audioMinutes(bytes)}분 · ${Math.max(1, Math.round(bytes / 1024 / 1024))}MB`;
}

/** 받는 소리의 꼴. 화면(MeetingRecorder)이 16kHz 한 소리길 16비트로 만든다 */
export const AUDIO_RATE = 16_000;

function dirOf(meetingId: number) {
  if (!Number.isSafeInteger(meetingId) || meetingId <= 0) throw new Error(`회의 번호가 틀렸다: ${meetingId}`);
  return path.join(secretDir(), "meeting-audio", String(meetingId));
}

/** 우리가 만든 WAV(머리 44바이트, 16kHz · 한 소리길 · 16비트)면 PCM 을, 아니면 null */
export function pcmOf(wav: Buffer) {
  if (wav.length <= 44) return null;
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") return null;
  if (wav.toString("ascii", 36, 40) !== "data") return null;
  if (wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) return null;
  if (wav.readUInt32LE(24) !== AUDIO_RATE) return null;
  return wav.subarray(44);
}

/** PCM 에 WAV 머리를 붙인다 */
export function wavOf(pcm: Buffer) {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVE", 8, "ascii");
  head.write("fmt ", 12, "ascii");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(AUDIO_RATE, 24);
  head.writeUInt32LE(AUDIO_RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "ascii");
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/** 조각 하나의 소리를 둔다. at 은 녹음 시작부터 그 조각이 시작된 때(ms) */
export async function keepChunkAudio(meetingId: number, seq: number, at: number, pcm: Buffer) {
  const dir = dirOf(meetingId);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `${seq}-${Math.max(0, Math.round(at))}.bin`);
  const temp = `${target}.${process.pid}.part`;
  await writeFile(temp, encryptBytes(pcm));
  await rename(temp, target);
}

/** 둔 조각들. 차례대로 */
export async function listChunkAudio(meetingId: number) {
  let names: string[];
  try {
    names = await readdir(dirOf(meetingId));
  } catch {
    return [];
  }
  const found = names
    .map((name) => name.match(/^(\d+)-(\d+)\.bin$/))
    .filter((m): m is RegExpMatchArray => m !== null);
  const dir = dirOf(meetingId);
  const out = await Promise.all(
    found.map(async (m) => ({
      seq: Number(m[1]),
      at: Number(m[2]),
      name: m[0],
      // 암호문 크기 - PCM 보다 머리(34바이트)만큼 크다. 묶는 데만 쓴다
      size: (await stat(path.join(dir, m[0]))).size,
    })),
  );
  return out.sort((a, b) => a.seq - b.seq);
}

export async function readChunkAudio(meetingId: number, name: string) {
  return decryptBytes(await readFile(path.join(dirOf(meetingId), name)));
}

/** 암호문이 PCM 보다 큰 만큼(머리 · iv · 인증 꼬리표). 조각마다 같다 */
let overhead: number | null = null;
function overheadOf() {
  overhead ??= encryptBytes(Buffer.alloc(0)).length;
  return overhead;
}

/** 둔 녹음 파일의 크기(바이트, PCM 기준). 없으면 0 */
export async function meetingAudioSize(meetingId: number) {
  const kept = await listChunkAudio(meetingId);
  return kept.reduce((sum, c) => sum + Math.max(0, c.size - overheadOf()), 0);
}

/**
 * 녹음 듣기(MYH-287). 조각들을 이어 WAV 하나로 보인다 - 전체 크기와, 바이트 범위를
 * 읽는 함수를 준다. 브라우저가 앞뒤로 옮겨 들을 때(Range) 필요한 조각만 복호화한다
 */
export async function meetingAudioFile(meetingId: number) {
  const kept = await listChunkAudio(meetingId);
  let offset = 44;
  const parts = kept.map((c) => {
    const length = Math.max(0, c.size - overheadOf());
    const part = { name: c.name, start: offset, length };
    offset += length;
    return part;
  });
  const total = offset;
  const head = wavOf(Buffer.alloc(0));
  head.writeUInt32LE(36 + (total - 44), 4);
  head.writeUInt32LE(total - 44, 40);
  /** [start, end] (끝 포함) 범위를 읽는다 */
  async function read(start: number, end: number) {
    const out: Buffer[] = [];
    if (start < 44) out.push(head.subarray(start, Math.min(44, end + 1)));
    for (const p of parts) {
      const from = Math.max(start, p.start);
      const to = Math.min(end + 1, p.start + p.length);
      if (from >= to) continue;
      const pcm = await readChunkAudio(meetingId, p.name);
      out.push(pcm.subarray(from - p.start, to - p.start));
    }
    return Buffer.concat(out);
  }
  return { total: kept.length ? total : 0, read };
}

/** 그 회의의 소리를 다 지운다 */
export async function dropMeetingAudio(meetingId: number) {
  await rm(dirOf(meetingId), { recursive: true, force: true });
}

/**
 * 조각을 다시 받아쓸 덩어리로 묶는다. 한 덩어리는 max 바이트(9분 ≈ 17MB - Gemini 에
 * 바로 실어 보낼 수 있는 크기) 안. at 은 첫 조각의 시작 때
 */
export function groupChunks<T extends { at: number; size: number }>(chunks: T[], max = 9 * 60 * AUDIO_RATE * 2) {
  const groups: { at: number; items: T[] }[] = [];
  let size = 0;
  for (const c of chunks) {
    const last = groups.at(-1);
    if (!last || size + c.size > max) {
      groups.push({ at: c.at, items: [c] });
      size = c.size;
    } else {
      last.items.push(c);
      size += c.size;
    }
  }
  return groups;
}

/**
 * 묶어 받아쓴 덩어리의 줄마다 시각을 어림한다(MYH-294). 받아쓰기 엔진은 시각을 주지 않아,
 * 글자 수를 소리 길이에 고르게 펴서 줄이 시작하는 글자가 소리의 어디쯤인지로 센다.
 * 덩어리 안 조각마다 시작 때(at, 녹음 시작부터 ms)를 따르므로, 녹음이 끊겼던 사이도 건너뛴다.
 * items 는 덩어리의 조각들(차례대로, bytes 는 PCM 크기). 줄마다 녹음 시작부터 ms 를 돌려준다
 */
export function spreadTimes(parts: string[], items: { at: number; bytes: number }[]) {
  const chars = parts.reduce((n, p) => n + p.length, 0);
  const bytes = items.reduce((n, c) => n + c.bytes, 0);
  const first = items[0]?.at ?? 0;
  if (chars === 0 || bytes === 0) return parts.map(() => first);
  let offset = 0;
  return parts.map((part) => {
    let pos = (offset / chars) * bytes;
    offset += part.length;
    for (const c of items) {
      if (pos < c.bytes) return Math.round(c.at + (pos / (AUDIO_RATE * 2)) * 1000);
      pos -= c.bytes;
    }
    return items.at(-1)!.at;
  });
}
