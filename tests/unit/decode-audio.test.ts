import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { decodeAudio, NoFfmpeg } from "@/lib/ai/decode-audio";
import { encodeWav } from "@/lib/ai/wav";

/** 실제로 소리를 푸는 시험은 ffmpeg 가 있는 곳에서만 돈다 */
const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("올린 녹음 풀기(MYH-289)", () => {
  it.skipIf(!hasFfmpeg)("44.1kHz 2.5초 WAV → 16kHz 1초 조각 셋", async () => {
    const wav = Buffer.from(encodeWav(new Float32Array(44_100 * 2.5), 44_100) as ArrayBuffer);
    const sizes: number[] = [];
    const count = await decodeAudio(wav, async (pcm) => void sizes.push(pcm.length), { chunkSeconds: 1 });
    expect(count).toBe(3);
    expect(sizes.slice(0, 2)).toEqual([32_000, 32_000]);
    expect(Math.abs(sizes[2] - 16_000)).toBeLessThan(400);
  });

  it.skipIf(!hasFfmpeg)("소리가 아니면 실패", async () => {
    await expect(decodeAudio(Buffer.from("소리 아님"), async () => {})).rejects.toThrow(/ffmpeg 실패/);
  });

  // 없는 프로그램 이름을 넘겨 ffmpeg 가 있는 곳에서도 돈다
  it("ffmpeg 가 없으면 NoFfmpeg", async () => {
    await expect(
      decodeAudio(Buffer.from("x"), async () => {}, { command: "no-such-ffmpeg" }),
    ).rejects.toBeInstanceOf(NoFfmpeg);
  });
});
