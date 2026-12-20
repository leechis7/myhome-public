import { and, desc, gte, lt, sql } from "drizzle-orm";
import { aiUsage, getDb } from "@/lib/db";
import { costOf, type Usage } from "@/lib/ai/prices";
import { monthOf, monthRange } from "@/lib/ai/usage-month";

/**
 * AI 사용 기록(MYH-289). 엔진을 부를 때마다 한 줄. 기록이 실패해도 AI 일은 그대로 간다.
 */
export async function recordUsage(task: string, usage: Usage) {
  try {
    await getDb()
      .insert(aiUsage)
      .values({
        engine: usage.engine,
        model: usage.model.slice(0, 80),
        task,
        inputTokens: Math.round(usage.inputTokens ?? 0),
        outputTokens: Math.round(usage.outputTokens ?? 0),
        seconds: usage.seconds ?? 0,
        costUsd: costOf(usage),
      });
  } catch (e) {
    console.warn("[ai] 사용 기록 실패", e);
  }
}

/** 그 달(서울 기준, 「2026-11」 - MYH-295) 엔진 · 모델 · 일마다 모은 것. 비우면 이번 달 */
export async function usageOfMonth(month = monthOf(new Date())) {
  const { from, to } = monthRange(month);
  const rows = await getDb()
    .select({
      engine: aiUsage.engine,
      model: aiUsage.model,
      task: aiUsage.task,
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsage.inputTokens}), 0)::bigint`,
      outputTokens: sql<number>`coalesce(sum(${aiUsage.outputTokens}), 0)::bigint`,
      seconds: sql<number>`coalesce(sum(${aiUsage.seconds}), 0)::float8`,
      costUsd: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float8`,
    })
    .from(aiUsage)
    .where(and(gte(aiUsage.at, from), lt(aiUsage.at, to)))
    .groupBy(aiUsage.engine, aiUsage.model, aiUsage.task)
    .orderBy(aiUsage.engine, aiUsage.model, aiUsage.task);
  return {
    month,
    rows: rows.map((r) => ({
      ...r,
      inputTokens: Number(r.inputTokens),
      outputTokens: Number(r.outputTokens),
      seconds: Number(r.seconds),
      costUsd: Number(r.costUsd),
    })),
  };
}

/** 기록이 있는 달들(최근 달이 먼저)과 달마다 부른 횟수 · 어림 비용(MYH-295) */
export async function usageMonths() {
  const month = sql<string>`to_char(${aiUsage.at} at time zone 'Asia/Seoul', 'YYYY-MM')`;
  const rows = await getDb()
    .select({
      month,
      calls: sql<number>`count(*)::int`,
      costUsd: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float8`,
    })
    .from(aiUsage)
    .groupBy(month)
    .orderBy(desc(month));
  return rows.map((r) => ({ month: r.month, calls: Number(r.calls), costUsd: Number(r.costUsd) }));
}

/** 상세 목록 한 쪽에 몇 줄 */
export const USAGE_PAGE = 100;

/** 그 달에 부른 것 하나하나(최근 것이 먼저, MYH-295). page 는 1부터 */
export async function usageCalls(month: string, page = 1) {
  const { from, to } = monthRange(month);
  const rows = await getDb()
    .select({
      id: aiUsage.id,
      at: aiUsage.at,
      engine: aiUsage.engine,
      model: aiUsage.model,
      task: aiUsage.task,
      inputTokens: aiUsage.inputTokens,
      outputTokens: aiUsage.outputTokens,
      seconds: aiUsage.seconds,
      costUsd: aiUsage.costUsd,
    })
    .from(aiUsage)
    .where(and(gte(aiUsage.at, from), lt(aiUsage.at, to)))
    .orderBy(desc(aiUsage.at), desc(aiUsage.id))
    .limit(USAGE_PAGE)
    .offset((Math.max(1, page) - 1) * USAGE_PAGE);
  return rows;
}
