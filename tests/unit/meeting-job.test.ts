import { describe, expect, it } from "vitest";
import { activeJob, JOB_STALE_MS, mergeGlossary, stalledJob, summaryPreview } from "@/lib/my-space/meeting-job";

describe("회의의 AI 일 (MYH-294)", () => {
  const now = Date.parse("2026-12-07T10:00:00Z");

  it("하고 있는 일을 돌려주고, 없으면 null", () => {
    expect(activeJob({ job: "summary", jobAt: new Date(now - 60_000) }, now)).toBe("summary");
    expect(activeJob({ job: null, jobAt: null }, now)).toBeNull();
    expect(stalledJob({ job: "summary", jobAt: new Date(now - 60_000) }, now)).toBeNull();
  });

  it("오래된 일은 멈춘 것으로 본다 - 다른 일을 받는다", () => {
    const old = { job: "relisten", jobAt: new Date(now - JOB_STALE_MS - 1) };
    expect(activeJob(old, now)).toBeNull();
    expect(stalledJob(old, now)).toBe("relisten");
  });

  it("모르는 일 이름은 없는 것으로 본다", () => {
    expect(activeJob({ job: "dance", jobAt: new Date(now) }, now)).toBeNull();
    expect(stalledJob({ job: "dance", jobAt: new Date(now) }, now)).toBeNull();
  });
});

describe("목록의 요약 미리보기 (MYH-294)", () => {
  const summary = `## 요약
- **4분기 견적** 일정을 정했다.
- 디자인 시안은 다음 주.
## 결정한 것
- 금요일까지 견적서
## 할 일
없음
\`\`\`myhome
[{"action":"todo","title":"견적서"}]
\`\`\``;

  it("「## 요약」 절만 한 줄로 잇고 기호를 뺀다", () => {
    expect(summaryPreview(summary)).toBe("4분기 견적 일정을 정했다. 디자인 시안은 다음 주.");
  });

  it("그 절이 없으면 앞의 글, 길면 자른다", () => {
    expect(summaryPreview("받아쓸 말이 없었습니다.")).toBe("받아쓸 말이 없었습니다.");
    const cut = summaryPreview(`## 요약\n${"가".repeat(300)}`, 50);
    expect(cut).toHaveLength(50);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("비었으면 빈 글자", () => {
    expect(summaryPreview(null)).toBe("");
    expect(summaryPreview("  ")).toBe("");
  });
});

describe("용어집 잇기 (MYH-294)", () => {
  it("환경설정 · 회의 용어집 · 참석자를 줄로 잇고 빈 것은 뺀다", () => {
    expect(mergeGlossary("레이지오라", " ", "김철수, 이영희")).toBe("레이지오라\n김철수, 이영희");
    expect(mergeGlossary(null, undefined)).toBe("");
  });
});
