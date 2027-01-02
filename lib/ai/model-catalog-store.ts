import { eq } from "drizzle-orm";
import { getDb, settings } from "@/lib/db";
import { siteConfig } from "@/lib/site/settings";
import { listClaudeModels } from "@/lib/ai/claude";
import { listOpenAiModels } from "@/lib/ai/openai";
import {
  choicesFor,
  claudeChoices,
  claudeEnough,
  openAiListenChoices,
  openAiTextChoices,
  type ModelCatalog,
  type ModelChoice,
} from "@/lib/ai/model-catalog";
import type { ModelSetting } from "@/lib/ai/engines";

/**
 * 받아온 모델 목록을 둔다(MYH-300). settings 테이블의 한 줄(JSON) - 모델 이름은 비밀이
 * 아니라 암호화하지 않는다. 받아오기가 실패하면 지난 목록을 그대로 두고, 한 번도 받지
 * 못했으면 코드의 목록(MODEL_CHOICES)을 쓴다.
 *
 * 하루에 한 번(미리 알림 타이머가 부른다)과 환경설정의 「연결 확인」 버튼에서 새로 받는다.
 * 키는 서버에서만 쓴다.
 */

const KEY = "ai_model_catalog";
const DAY = 24 * 60 * 60 * 1000;

function isChoices(v: unknown): v is ModelChoice[] {
  return Array.isArray(v) && v.every((c) => typeof c?.id === "string" && typeof c?.label === "string");
}

/** 저장된 JSON 을 읽는다. 꼴이 틀린 갈래는 버린다 */
export function parseCatalog(raw: string | null | undefined): ModelCatalog {
  if (!raw) return {};
  let v: { claude?: { at?: unknown; models?: unknown }; openai?: { at?: unknown; text?: unknown; listen?: unknown } };
  try {
    v = JSON.parse(raw);
  } catch {
    return {};
  }
  const out: ModelCatalog = {};
  if (typeof v?.claude?.at === "string" && isChoices(v.claude.models)) {
    out.claude = { at: v.claude.at, models: v.claude.models };
  }
  if (typeof v?.openai?.at === "string" && isChoices(v.openai.text) && isChoices(v.openai.listen)) {
    out.openai = { at: v.openai.at, text: v.openai.text, listen: v.openai.listen };
  }
  return out;
}

export async function readCatalog(): Promise<ModelCatalog> {
  try {
    const [row] = await getDb().select({ value: settings.value }).from(settings).where(eq(settings.key, KEY));
    return parseCatalog(row?.value);
  } catch {
    // DB 에 닿지 못하면(빌드 · 첫 설치) 코드의 목록을 쓴다
    return {};
  }
}

async function writeCatalog(catalog: ModelCatalog) {
  const value = JSON.stringify(catalog);
  await getDb()
    .insert(settings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}

/** 마지막으로 받은 때가 오래됐나 */
export function isStale(at: string | undefined, now = Date.now(), maxAgeMs = DAY) {
  const t = at ? Date.parse(at) : NaN;
  return !Number.isFinite(t) || now - t > maxAgeMs;
}

export type RefreshResult = Record<"claude" | "openai", "ok" | "failed" | "skipped">;

/**
 * 오래된(하루가 지난) 목록을 새로 받는다. force 면 나이를 보지 않는다. only 로 한 곳만.
 * 실패한 곳은 지난 목록을 그대로 둔다
 */
export async function refreshModelCatalog({
  force = false,
  only,
}: { force?: boolean; only?: "claude" | "openai" } = {}): Promise<RefreshResult> {
  const result: RefreshResult = { claude: "skipped", openai: "skipped" };
  const c = await siteConfig();
  const catalog = await readCatalog();
  const now = new Date().toISOString();
  let changed = false;
  if (c.anthropicApiKey && only !== "openai" && (force || isStale(catalog.claude?.at))) {
    try {
      const models = claudeChoices(await listClaudeModels(c.anthropicApiKey, claudeEnough));
      if (models.length === 0) throw new Error("쓸 수 있는 Claude 모델이 없다");
      catalog.claude = { at: now, models };
      changed = true;
      result.claude = "ok";
    } catch (e) {
      console.warn("[ai] Claude 모델 목록을 받지 못해 지난 목록을 씁니다:", e instanceof Error ? e.message : e);
      result.claude = "failed";
    }
  }
  if (c.openaiApiKey && only !== "claude" && (force || isStale(catalog.openai?.at))) {
    try {
      const all = await listOpenAiModels(c.openaiApiKey);
      const text = openAiTextChoices(all);
      const listen = openAiListenChoices(all);
      if (text.length === 0 || listen.length === 0) throw new Error("쓸 수 있는 OpenAI 모델이 없다");
      catalog.openai = { at: now, text, listen };
      changed = true;
      result.openai = "ok";
    } catch (e) {
      console.warn("[ai] OpenAI 모델 목록을 받지 못해 지난 목록을 씁니다:", e instanceof Error ? e.message : e);
      result.openai = "failed";
    }
  }
  if (changed) await writeCatalog(catalog);
  return result;
}

/** 환경설정의 모델 칸마다 보일 목록. current 는 지금 저장된 값 */
export async function modelChoices(current: Partial<Record<ModelSetting, string | null>>) {
  const catalog = await readCatalog();
  const names: ModelSetting[] = ["geminiModel", "claudeModel", "openaiModel", "openaiListenModel"];
  return Object.fromEntries(names.map((n) => [n, choicesFor(n, catalog, current[n])])) as Record<
    ModelSetting,
    ModelChoice[]
  >;
}
