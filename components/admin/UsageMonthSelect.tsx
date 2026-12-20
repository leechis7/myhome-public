"use client";

import { useRouter } from "next/navigation";

/**
 * AI 사용량의 달 고르기(MYH-295). 고르면 바로 그 달로 간다. 자바스크립트가 없으면 옆
 * 「보기」 버튼으로 보낸다
 */
export default function UsageMonthSelect({
  months,
  month,
}: {
  months: { month: string; label: string }[];
  month: string;
}) {
  const router = useRouter();
  return (
    <select
      name="month"
      defaultValue={month}
      aria-label="달"
      onChange={(e) => router.push(`/admin/ai/usage?month=${e.currentTarget.value}`)}
      className="rounded-lg border border-border bg-background px-2 py-2 text-sm outline-none focus:border-foreground/40"
    >
      {months.map((m) => (
        <option key={m.month} value={m.month}>
          {m.label}
        </option>
      ))}
    </select>
  );
}
