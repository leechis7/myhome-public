import { saveTaskEnginesAction } from "@/app/admin/settings/actions";
import { AI_ENGINES, AI_TASKS, ENGINE_NAMES, readTaskEngines, TASK_NAMES } from "@/lib/ai/engines";
import { envSetting, siteConfig } from "@/lib/site/settings";
import SubmitButton from "@/components/SubmitButton";

const field =
  "rounded-lg border border-border bg-transparent px-2 py-1 text-sm outline-none focus:border-foreground/40";

/**
 * 일마다 먼저 쓸 엔진(MYH-289). 고르지 않은 일은 위 「쓰는 엔진과 차례」 대로 묻는다.
 * 고른 엔진이 실패하면 차례의 다음 엔진으로 넘어간다
 */
export default async function TaskEngineSettings({ notice }: { notice?: string }) {
  const c = await siteConfig();
  const picked = readTaskEngines(c.aiTaskEngines);
  const ready = {
    openclaw: Boolean(c.openclawUrl && c.openclawToken),
    gemini: Boolean(c.geminiApiKey),
    claude: Boolean(c.anthropicApiKey),
    openai: Boolean(c.openaiApiKey),
  };
  const locked = Boolean(envSetting("aiTaskEngines"));
  return (
    <div id="tasks" className="scroll-mt-24">
      <h4 className="text-base font-semibold">일마다 쓸 엔진</h4>
      <p className="mt-1 text-xs text-muted">
        일마다 먼저 물을 엔진을 고릅니다. 그 엔진이 안 되면 위 차례의 다음 엔진으로 넘어갑니다. 「차례대로」 면
        위 차례를 그대로 씁니다.
      </p>
      {locked ? (
        <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">● .env 의 AI_TASK_ENGINES 를 씁니다</p>
      ) : notice === "saved" ? (
        <p role="status" className="mt-2 text-sm text-foreground/80">
          저장했습니다.
        </p>
      ) : null}
      <form action={saveTaskEnginesAction} aria-label="일마다 쓸 엔진" className="mt-3">
        <div className="divide-y divide-border rounded-lg border border-border">
          {TASK_NAMES.map((task) => (
            <div key={task} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <label htmlFor={`task-${task}`}>{AI_TASKS[task].label}</label>
              <select
                id={`task-${task}`}
                name={`task-${task}`}
                defaultValue={picked[task] ?? ""}
                disabled={locked}
                className={field}
              >
                <option value="">차례대로</option>
                {ENGINE_NAMES.map((e) => (
                  <option key={e} value={e}>
                    {AI_ENGINES[e].label}
                    {ready[e] ? "" : ` (${AI_ENGINES[e].needs} 없음)`}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        {locked ? null : (
          <SubmitButton className="mt-3 rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90">
            일마다 쓸 엔진 저장
          </SubmitButton>
        )}
      </form>
    </div>
  );
}
