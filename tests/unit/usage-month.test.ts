import { describe, expect, it } from "vitest";
import { monthLabel, monthOf, monthRange, readMonth } from "@/lib/ai/usage-month";

// AI 사용량의 달(MYH-295) - 서울 기준
describe("usage-month", () => {
  it("서울 날짜로 달을 센다", () => {
    // UTC 11/30 15:00 = 서울 12/1 0시
    expect(monthOf(new Date("2026-11-30T15:00:00Z"))).toBe("2026-12");
    expect(monthOf(new Date("2026-11-30T14:59:59Z"))).toBe("2026-11");
  });

  it("달의 처음과 다음 달 처음(서울 0시)", () => {
    expect(monthRange("2026-11")).toEqual({
      from: new Date("2026-10-31T15:00:00Z"),
      to: new Date("2026-11-30T15:00:00Z"),
    });
    expect(monthRange("2026-12").to).toEqual(new Date("2026-12-31T15:00:00Z"));
  });

  it("주소의 달은 꼴이 맞을 때만", () => {
    expect(readMonth("2026-11")).toBe("2026-11");
    for (const bad of ["2026-13", "2026-00", "2026-1", "x", undefined, ["2026-11"]]) {
      expect(readMonth(bad)).toBeNull();
    }
  });

  it("「2026년 11월」", () => {
    expect(monthLabel("2026-01")).toBe("2026년 1월");
  });
});
