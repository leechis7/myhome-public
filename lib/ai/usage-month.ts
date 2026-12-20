/**
 * AI 사용량의 달(MYH-295). 「2026-11」 꼴, 서울 기준 1일 0시부터 다음 달 1일 0시 전까지.
 * DB 없이 돌아 단위 시험이 본다
 */

const SEOUL = 9 * 3600_000;

/** 그때가 서울로 몇 년 몇 월인가 → 「2026-11」 */
export function monthOf(now: Date) {
  const seoul = new Date(now.getTime() + SEOUL);
  return `${seoul.getUTCFullYear()}-${String(seoul.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** 「2026-11」 꼴이 맞으면 그대로, 아니면 null */
export function readMonth(value: unknown) {
  if (typeof value !== "string") return null;
  const m = value.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? value : null;
}

/** 그 달의 [처음, 다음 달 처음) */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, 1) - SEOUL),
    to: new Date(Date.UTC(y, m, 1) - SEOUL),
  };
}

/** 「2026-11」 → 「2026년 11월」 */
export function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${y}년 ${m}월`;
}
