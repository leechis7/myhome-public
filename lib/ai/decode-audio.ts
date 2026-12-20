import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * 올린 녹음 파일(m4a · mp3 · ogg …)을 ffmpeg 로 풀어 16kHz · 한 소리길 · 16비트 PCM 조각으로
 * 나눈다(MYH-289). 회의 녹음과 같은 꼴이 되어 9분씩 받아쓰고(OpenAI 25MB 제한 안),
 * 회의 화면에서 다시 듣고 지울 수 있다.
 *
 * m4a 는 앞뒤를 오가며 읽어야 해서 파이프가 아니라 임시 파일로 넘긴다. 임시 파일은 끝나면
 * 바로 지운다. ffmpeg 가 없으면 NoFfmpeg 를 던진다 - 부르는 쪽이 파일 통째 받아쓰기로 간다.
 */

export class NoFfmpeg extends Error {
  constructor() {
    super("ffmpeg 가 없다");
  }
}

export const DECODE_RATE = 16_000;

export async function decodeAudio(
  bytes: Buffer,
  onChunk: (pcm: Buffer, index: number) => Promise<void>,
  {
    chunkSeconds = 60,
    timeoutMs = 10 * 60_000,
    command = "ffmpeg",
  }: { chunkSeconds?: number; timeoutMs?: number; /** 부를 프로그램(시험에서 없는 이름을 넘긴다) */ command?: string } = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "myhome-audio-"));
  const input = path.join(dir, "input");
  try {
    await writeFile(input, bytes, { mode: 0o600 });
    const child = spawn(
      command,
      ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", input, "-vn", "-ac", "1", "-ar", String(DECODE_RATE), "-f", "s16le", "pipe:1"],
      { stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs },
    );
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-1000);
    });
    const done = new Promise<void>((resolve, reject) => {
      child.once("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new NoFfmpeg() : e));
      child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 실패(${code}): ${stderr.trim()}`))));
    });
    done.catch(() => {});
    const size = DECODE_RATE * 2 * chunkSeconds;
    let buf = Buffer.alloc(0);
    let index = 0;
    for await (const data of child.stdout as AsyncIterable<Buffer>) {
      buf = Buffer.concat([buf, data]);
      while (buf.length >= size) {
        await onChunk(buf.subarray(0, size), index++);
        buf = buf.subarray(size);
      }
    }
    await done;
    // 16비트라 짝수 바이트로
    const rest = buf.subarray(0, buf.length - (buf.length % 2));
    if (rest.length > 0) await onChunk(rest, index++);
    return index;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
