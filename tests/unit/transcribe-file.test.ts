import { describe, expect, it } from "vitest";
import { splitTranscript } from "@/lib/ai/transcribe-file";

describe("splitTranscript (MYH-271)", () => {
  it("빈 줄마다 조각으로, 긴 문단은 다시 자른다", () => {
    expect(splitTranscript("가\n\n나\n다\n\n\n  ")).toEqual(["가", "나\n다"]);
    expect(splitTranscript("가".repeat(5), 2)).toEqual(["가가", "가가", "가"]);
    expect(splitTranscript("")).toEqual([]);
  });
});

describe("splitTranscript - 빈 줄 없는 긴 글 (MYH-289)", () => {
  it("문장 끝에서 나눈다", () => {
    const text = "첫 문장입니다. 둘째 문장이에요? 셋째!";
    expect(splitTranscript(text, 2000, 20)).toEqual(["첫 문장입니다. 둘째 문장이에요?", "셋째!"]);
  });
});
