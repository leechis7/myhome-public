import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/site", () => ({ site: { url: "https://example.test" } }));
vi.mock("@/lib/db", () => ({}));
vi.mock("@/lib/telegram/notify", () => ({ notifyTelegram: vi.fn() }));

const { hoursDue, meetingAlertMessage } = await import("@/lib/my-space/meeting-alerts");

const start = new Date("2026-11-28T10:00:00+09:00");
const at = (min: number) => new Date(start.getTime() + min * 60_000);

describe("hoursDue", () => {
  it("1시간 전에는 알리지 않는다", () => {
    expect(hoursDue(start, at(59))).toBeNull();
  });
  it("지난 시간 수를 돌려준다", () => {
    expect(hoursDue(start, at(60))).toBe(1);
    expect(hoursDue(start, at(125))).toBe(2);
  });
  it("12시간이 넘으면 그만 알린다", () => {
    expect(hoursDue(start, at(12 * 60 + 5))).toBe(12);
    expect(hoursDue(start, at(13 * 60))).toBeNull();
  });
});

describe("meetingAlertMessage", () => {
  const base = { id: 7, title: "주간 회의", hours: 1, chunks: 118, now: at(60) };
  it("잘 받아쓰고 있으면 경고가 없다", () => {
    const text = meetingAlertMessage({ ...base, lastAt: at(59.5) });
    expect(text).toContain("회의 녹음 1시간째");
    expect(text).toContain("받아쓴 조각 118개 · 방금 받아썼습니다");
    expect(text).not.toContain("⚠️");
    expect(text).toContain("https://example.test/admin/ai/meetings/7");
  });
  it("받아쓰기가 오래 없으면 멈췄을 수 있다고 알린다", () => {
    const text = meetingAlertMessage({ ...base, lastAt: at(40) });
    expect(text).toContain("마지막 받아쓰기 20분 전");
    expect(text).toContain("⚠️");
  });
  it("받아쓴 것이 없을 때", () => {
    const text = meetingAlertMessage({ ...base, chunks: 0, lastAt: null });
    expect(text).toContain("아직 받아쓴 것이 없습니다");
    expect(text).toContain("⚠️");
  });
});
