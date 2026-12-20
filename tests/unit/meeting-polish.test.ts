import { describe, expect, it } from "vitest";
import { parsePolished, polishBatches, polishPrompt } from "@/lib/ai/meeting-polish";

const lines = [
  { seq: 0, text: "오늘 회의는 마이홈 배포 건입니다" },
  { seq: 1, text: "[녹음 끊김 01:00–01:30]" },
  { seq: 2, text: "홍길동 님이\n정리하기로 했습니다" },
];

describe("polishPrompt", () => {
  it("회의의 참석자를 넘기고, 줄로 나눈 용어집은 쉼표로 잇는다 (MYH-294)", () => {
    const p = polishPrompt(polishBatches(lines)[0], {
      glossary: "myhome\n오픈클로",
      title: "t",
      participants: "홍길동, 김철수",
    });
    expect(p).toContain("용어집: myhome, 오픈클로");
    expect(p).toContain("참석자: 홍길동, 김철수");
    expect(polishPrompt(polishBatches(lines)[0], { glossary: "", title: "t" })).not.toContain("참석자:");
  });

  it("다듬을 줄에 번호를 붙이고 줄바꿈을 편다", () => {
    const p = polishPrompt(polishBatches(lines)[0], { glossary: "myhome, 오픈클로", title: "주간 회의" });
    expect(p).toContain("[0] 오늘 회의는 마이홈 배포 건입니다");
    expect(p).toContain("[2] 홍길동 님이 정리하기로 했습니다");
    expect(p).not.toContain("녹음 끊김 01:00");
    expect(p).toContain("용어집: myhome, 오픈클로");
  });

  it("기억한 요청을 넣는다 (MYH-293)", () => {
    const batch = [{ seq: 0, text: "김 부장이 말했다" }];
    const p = polishPrompt(batch, { glossary: "", title: "t", requests: ["김 부장은 김철수 부장으로", " "] });
    expect(p).toContain("1. 김 부장은 김철수 부장으로");
    expect(p.indexOf("1. 김 부장은")).toBeLessThan(p.indexOf("대본:"));
    expect(polishPrompt(batch, { glossary: "", title: "t" })).not.toContain("고쳐 달라고 요청했다");
  });
});

describe("polishBatches", () => {
  it("길이로 나눈다", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ seq: i, text: "가".repeat(40) }));
    expect(polishBatches(many, 100).map((b) => b.length)).toEqual([2, 2, 1]);
  });
});

describe("parsePolished", () => {
  const sent = [lines[0], lines[2]];
  it("보낸 번호만 읽는다", () => {
    const got = parsePolished("[0] 오늘 회의는 myhome 배포 건입니다\n[1] 끼어든 줄\n[2] 홍길동 님이 정리하기로 했습니다\n잡담", sent);
    expect([...got.entries()]).toEqual([
      [0, "오늘 회의는 myhome 배포 건입니다"],
      [2, "홍길동 님이 정리하기로 했습니다"],
    ]);
  });
  it("빈 글 · 두 번 온 번호는 버린다", () => {
    const got = parsePolished("[0]\n[2] 처음\n[2] 나중", sent);
    expect([...got.entries()]).toEqual([[2, "처음"]]);
  });
});
