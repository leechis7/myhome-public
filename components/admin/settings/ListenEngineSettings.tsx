import { saveListenEnginesAction } from "@/app/admin/settings/actions";
import { LISTEN_ENGINES, readListenEngines } from "@/lib/ai/engines";
import { envSetting, siteConfig } from "@/lib/site/settings";
import SubmitButton from "@/components/SubmitButton";

const small =
  "rounded-md border border-border px-2 py-0.5 text-xs transition-colors hover:bg-foreground/5 disabled:opacity-30 disabled:hover:bg-transparent";

/**
 * 받아쓰기 엔진의 차례 · 사용(MYH-289). 회의 녹음 · 일기 · 텔레그램 음성을 위의 엔진부터
 * 받아쓰고, 실패하거나 시간이 넘으면 다음 것으로. 키가 없는 엔진은 건너뛴다
 */
export default async function ListenEngineSettings({ notice }: { notice?: string }) {
  const c = await siteConfig();
  const list = readListenEngines(c.listenEngines);
  const ready = { gemini: Boolean(c.geminiApiKey), openai: Boolean(c.openaiApiKey) };
  return (
    <div>
      <h4 className="text-base font-semibold">받아쓰기 엔진과 차례</h4>
      <p className="mt-1 text-xs text-muted">
        회의 녹음 · 말로 쓰는 일기 · 텔레그램 음성을 위에 있는 엔진부터 받아쓰고, 실패하거나 너무
        오래 걸리면 다음 것으로 넘어갑니다. Gemini 는 무료 등급, OpenAI 는 1분에 $0.003~0.0045 입니다.
      </p>
      {envSetting("listenEngines") ? (
        <>
          <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
            ● .env 의 LISTEN_ENGINES 를 씁니다
          </p>
          <ol className="mt-2 divide-y divide-border rounded-lg border border-border text-sm">
            {list.map(({ engine, on }, i) => (
              <li key={engine} className="flex gap-3 px-3 py-2">
                <span className="w-4 text-xs text-muted tabular-nums">{i + 1}</span>
                <span className={on ? "" : "text-muted line-through"}>{LISTEN_ENGINES[engine].label}</span>
                {on ? null : <span className="text-xs text-muted">끔</span>}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      {envSetting("listenEngines") ? null : notice === "saved" ? (
        <p role="status" className="mt-2 text-sm text-foreground/80">
          저장했습니다.
        </p>
      ) : null}
      {envSetting("listenEngines") ? null : (
      <form action={saveListenEnginesAction} aria-label="받아쓰기 엔진" className="mt-3">
        <ol className="divide-y divide-border rounded-lg border border-border">
          {list.map(({ engine, on }, i) => {
            const meta = LISTEN_ENGINES[engine];
            return (
              <li key={engine} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input type="hidden" name="order" value={engine} />
                <span className="w-4 text-xs text-muted tabular-nums">{i + 1}</span>
                <label className="flex flex-1 items-center gap-2">
                  <input type="checkbox" name="on" value={engine} defaultChecked={on} />
                  <span>{meta.label}</span>
                  {!ready[engine] ? (
                    <span className="text-xs text-amber-700 dark:text-amber-400">
                      {meta.needs} 없음 · 건너뜀
                    </span>
                  ) : null}
                </label>
                <SubmitButton
                  name="move"
                  value={`${engine}:up`}
                  disabled={i === 0}
                  aria-label={`${meta.label} 위로`}
                  className={small}
                >
                  ↑
                </SubmitButton>
                <SubmitButton
                  name="move"
                  value={`${engine}:down`}
                  disabled={i === list.length - 1}
                  aria-label={`${meta.label} 아래로`}
                  className={small}
                >
                  ↓
                </SubmitButton>
              </li>
            );
          })}
        </ol>
        <SubmitButton
          className="mt-3 rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90"
        >
          받아쓰기 차례 저장
        </SubmitButton>
      </form>
      )}
    </div>
  );
}
