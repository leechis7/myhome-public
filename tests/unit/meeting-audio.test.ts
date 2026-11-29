import { describe, expect, it } from "vitest";
import { encodeWav } from "@/lib/ai/wav";
import { AUDIO_RATE, groupChunks, pcmOf, wavOf } from "@/lib/my-space/meeting-audio";

// 전체 녹음으로 다시 받아쓰기(MYH-287)
describe("회의 소리 보관", () => {
  it("화면이 만든 WAV 에서 PCM 을 떼고 다시 붙이면 같다", () => {
    const wav = Buffer.from(encodeWav(new Float32Array([0, 0.5, -0.5, 1]), AUDIO_RATE));
    const pcm = pcmOf(wav);
    expect(pcm?.length).toBe(8);
    expect(wavOf(pcm!).equals(wav)).toBe(true);
  });

  it("다른 꼴의 소리는 두지 않는다", () => {
    expect(pcmOf(Buffer.from(encodeWav(new Float32Array(4), 44_100)))).toBeNull();
    expect(pcmOf(Buffer.from("not a wav file at all, just some text here....."))).toBeNull();
  });

  it("조각을 크기 한도 안에서 묶고 첫 조각의 시작 때를 단다", () => {
    const chunks = [0, 30_000, 60_000, 90_000].map((at) => ({ at, size: 10 }));
    const groups = groupChunks(chunks, 25);
    expect(groups.map((g) => [g.at, g.items.length])).toEqual([
      [0, 2],
      [60_000, 2],
    ]);
  });
});
