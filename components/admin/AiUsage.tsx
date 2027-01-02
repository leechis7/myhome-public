import Link from "next/link";
import UsageMonthSelect from "@/components/admin/UsageMonthSelect";
import { AI_ENGINES, AI_TASKS, ENGINE_NAMES, isAiTask, TASK_NAMES } from "@/lib/ai/engines";
import { formatUsd, hasPrice } from "@/lib/ai/prices";
import { USAGE_PAGE, usageCalls, usageMonths, usageOfMonth } from "@/lib/ai/usage";
import { monthLabel, monthOf } from "@/lib/ai/usage-month";

function engineLabel(engine: string) {
  return engine in AI_ENGINES ? AI_ENGINES[engine as keyof typeof AI_ENGINES].label : engine;
}

function taskLabel(task: string) {
  if (task === "listen") return "받아쓰기";
  return isAiTask(task) ? AI_TASKS[task].label : task;
}

/** 환경설정 › AI 사용 과 같은 차례로: 엔진(오픈클로 → Gemini → Claude → OpenAI) → 모델 → 일(일마다 쓸 엔진 차례, 받아쓰기는 끝) */
function rank(list: readonly string[], value: string) {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
}

const num = new Intl.NumberFormat("ko-KR");

/** 1234초 → 「20분 34초」 */
function minutes(seconds: number) {
  const s = Math.round(seconds);
  if (s === 0) return "";
  const m = Math.floor(s / 60);
  return m ? `${m}분${s % 60 ? ` ${s % 60}초` : ""}` : `${s}초`;
}

function tokens(input: number, output: number) {
  return input || output ? `${num.format(input)} / ${num.format(output)}` : "";
}

/** 상세 목록의 때 「11. 30. 14:05」 */
const whenFmt = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Seoul",
});

const th = "px-3 py-1.5 font-medium";
const td = "px-3 py-1.5";

/**
 * AI 사용량(MYH-289 · MYH-295). 달을 골라(기록이 있는 모든 달) 엔진 · 모델 · 일마다 모은 표와,
 * 부른 것 하나하나의 상세 목록(100줄씩)을 보인다. 비용은 lib/ai/prices.ts 의 표준 가격으로 센 어림이다
 */
/** 단가를 모르는 모델(MYH-300)은 $0 이 아니라 「비용 추정 불가」 */
function cost(r: { engine: string; model: string; costUsd: number }) {
  return hasPrice(r.engine, r.model) ? formatUsd(r.costUsd) : "비용 추정 불가";
}

export default async function AiUsage({ month: asked, page = 1 }: { month?: string | null; page?: number }) {
  const thisMonth = monthOf(new Date());
  const month = asked ?? thisMonth;
  const [{ rows }, months, calls] = await Promise.all([
    usageOfMonth(month).catch(() => ({ month, rows: [] })),
    usageMonths().catch(() => []),
    usageCalls(month, page).catch(() => []),
  ]);
  rows.sort(
    (a, b) =>
      rank(ENGINE_NAMES, a.engine) - rank(ENGINE_NAMES, b.engine) ||
      a.model.localeCompare(b.model) ||
      rank(TASK_NAMES, a.task) - rank(TASK_NAMES, b.task),
  );
  const total = rows.reduce((sum, r) => sum + r.costUsd, 0);
  const count = rows.reduce((sum, r) => sum + r.calls, 0);
  const pages = Math.max(1, Math.ceil(count / USAGE_PAGE));

  // 고를 달: 기록이 있는 달 + 이번 달 · 보고 있는 달(기록이 없어도)
  const known = new Map(months.map((m) => [m.month, m]));
  const choices = [...new Set([thisMonth, month, ...known.keys()])]
    .sort()
    .reverse()
    .map((m) => {
      const k = known.get(m);
      return { month: m, label: k ? `${monthLabel(m)} · ${formatUsd(k.costUsd)}` : monthLabel(m) };
    });
  const at = (p: number) => `/admin/ai/usage?month=${month}${p > 1 ? `&page=${p}` : ""}#calls`;

  return (
    <section aria-labelledby="ai-usage">
      <form action="/admin/ai/usage" className="flex flex-wrap items-center gap-3">
        <h1 id="ai-usage" className="text-xl font-semibold">
          AI 사용량
        </h1>
        <UsageMonthSelect months={choices} month={month} />
        <noscript>
          <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm">
            보기
          </button>
        </noscript>
      </form>
      <p className="mt-1 text-xs text-muted">
        비용은 표준 가격으로 센 어림입니다. Gemini 는 무료 등급, 오픈클로는 게이트웨이 구독이라 $0 으로 셉니다.
        실제 청구는 각 회사의 사용량 화면에서 확인하세요.
      </p>

      <h2 className="mt-6 text-base font-semibold">{monthLabel(month)} 모아 보기</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">이 달에는 기록이 없습니다.</p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-foreground/5 text-xs text-muted">
              <tr>
                <th className={`${th} text-left`}>엔진 · 모델</th>
                <th className={`${th} text-left`}>일</th>
                <th className={`${th} text-right`}>횟수</th>
                <th className={`${th} text-right`}>토큰(입력 / 출력)</th>
                <th className={`${th} text-right`}>소리</th>
                <th className={`${th} text-right`}>어림 비용</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={`${r.engine}-${r.model}-${r.task}`}>
                  <td className={td}>
                    {engineLabel(r.engine)}
                    <span className="block font-mono text-xs text-muted">{r.model}</span>
                  </td>
                  <td className={td}>{taskLabel(r.task)}</td>
                  <td className={`${td} text-right tabular-nums`}>{num.format(r.calls)}</td>
                  <td className={`${td} text-right tabular-nums`}>{tokens(r.inputTokens, r.outputTokens)}</td>
                  <td className={`${td} text-right tabular-nums`}>{minutes(r.seconds)}</td>
                  <td className={`${td} text-right tabular-nums`}>{cost(r)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-border font-medium">
              <tr>
                <td className={td} colSpan={2}>
                  합계
                </td>
                <td className={`${td} text-right tabular-nums`}>{num.format(count)}</td>
                <td className={td} colSpan={2} />
                <td className={`${td} text-right tabular-nums`}>
                  {formatUsd(total)}
                  {rows.some((r) => !hasPrice(r.engine, r.model)) ? (
                    <span className="block text-xs font-normal text-muted">추정 불가 제외</span>
                  ) : null}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {count > 0 ? (
        <>
          <h2 id="calls" className="mt-8 scroll-mt-24 text-base font-semibold">
            상세 목록
            <span className="ml-2 text-xs font-normal text-muted">
              최근 것부터 · {num.format(count)}건{pages > 1 ? ` · ${page} / ${pages}쪽` : ""}
            </span>
          </h2>
          <div className="mt-2 overflow-x-auto rounded-lg border border-border">
            <table aria-label="AI 사용 상세 목록" className="w-full text-sm">
              <thead className="bg-foreground/5 text-xs text-muted">
                <tr>
                  <th className={`${th} text-left`}>때</th>
                  <th className={`${th} text-left`}>엔진 · 모델</th>
                  <th className={`${th} text-left`}>일</th>
                  <th className={`${th} text-right`}>토큰(입력 / 출력)</th>
                  <th className={`${th} text-right`}>소리</th>
                  <th className={`${th} text-right`}>어림 비용</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {calls.map((c) => (
                  <tr key={c.id}>
                    <td className={`${td} whitespace-nowrap text-xs text-muted tabular-nums`}>{whenFmt.format(c.at)}</td>
                    <td className={td}>
                      {engineLabel(c.engine)}
                      <span className="block font-mono text-xs text-muted">{c.model}</span>
                    </td>
                    <td className={td}>{taskLabel(c.task)}</td>
                    <td className={`${td} text-right tabular-nums`}>{tokens(c.inputTokens, c.outputTokens)}</td>
                    <td className={`${td} text-right tabular-nums`}>{minutes(c.seconds)}</td>
                    <td className={`${td} text-right tabular-nums`}>{cost(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 ? (
            <nav aria-label="상세 목록 쪽" className="mt-3 flex items-center gap-3 text-sm">
              {page > 1 ? (
                <Link href={at(page - 1)} className="text-muted underline underline-offset-4 hover:text-foreground">
                  ← 더 최근
                </Link>
              ) : null}
              {page < pages ? (
                <Link href={at(page + 1)} className="text-muted underline underline-offset-4 hover:text-foreground">
                  더 지난 →
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
