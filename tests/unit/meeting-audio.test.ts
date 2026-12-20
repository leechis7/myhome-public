import { describe, expect, it } from "vitest";
import { encodeWav } from "@/lib/ai/wav";
import { AUDIO_RATE, groupChunks, pcmOf, spreadTimes, wavOf } from "@/lib/my-space/meeting-audio";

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

// 9분씩 묶어 다시 받아쓸 때 줄마다 시각을 나눠 단다(MYH-294)
describe("spreadTimes", () => {
  const sec = AUDIO_RATE * 2; // 1초의 PCM 바이트

  it("글자 수에 따라 덩어리 안에 고르게 편다", () => {
    const items = [0, 30_000, 60_000].map((at) => ({ at, bytes: 30 * sec }));
    // 90초에 글자 90개 - 30글자마다 30초
    expect(spreadTimes(["가".repeat(30), "나".repeat(30), "다".repeat(30)], items)).toEqual([0, 30_000, 60_000]);
    expect(spreadTimes(["가".repeat(45), "나".repeat(45)], items)).toEqual([0, 45_000]);
  });

  it("덩어리가 녹음 중간에서 시작하면 그 때부터 센다", () => {
    const items = [540_000, 570_000].map((at) => ({ at, bytes: 30 * sec }));
    expect(spreadTimes(["가".repeat(10), "나".repeat(10)], items)).toEqual([540_000, 570_000]);
  });

  it("녹음이 끊겼던 사이는 건너뛴다", () => {
    // 0~30초 다음 5분 끊겼다가 330초부터 30초
    const items = [
      { at: 0, bytes: 30 * sec },
      { at: 330_000, bytes: 30 * sec },
    ];
    expect(spreadTimes(["가".repeat(10), "나".repeat(10)], items)).toEqual([0, 330_000]);
  });

  it("글이 없거나 소리가 없으면 덩어리 시작 때", () => {
    expect(spreadTimes(["", ""], [{ at: 60_000, bytes: sec }])).toEqual([60_000, 60_000]);
    expect(spreadTimes(["가"], [])).toEqual([0]);
  });
});
