"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/security/auth";
import { configSources, saveConfig, siteConfig, type SettingName } from "@/lib/site/settings";
import { isEditorKind } from "@/lib/posts/editor-kinds";
import { isBookSource, moveSource, readSources, writeSources } from "@/lib/books/sources";
import { isKakaoKey, isNlkKey, isYes24Key } from "@/lib/books/lookup-key";
import { DEFAULT_SUMMARY_PROMPT } from "@/lib/books/summary";
import { hashToken, newToken } from "@/lib/api/auth";
import { revokeGrant } from "@/lib/oauth/store";
import {
  isAiEngine,
  isListenEngine,
  modelOf,
  moveEngine,
  readEngines,
  readListenEngines,
  TASK_NAMES,
  writeEngines,
  writeTaskEngines,
  type AiEngine,
  type AiTask,
} from "@/lib/ai/engines";
import { errorOf, testClaudeKey } from "@/lib/ai/claude";
import { testOpenAiKey } from "@/lib/ai/openai";
import { refreshModelCatalog } from "@/lib/ai/model-catalog-store";
import { DEFAULT_TODO_PROMPT } from "@/lib/telegram/classify";
import { DEFAULT_POST_PROMPT } from "@/lib/posts/ai-meta";
import { DEFAULT_DIARY_PROMPT } from "@/lib/my-space/diary-ai";
import { MORE_PROMPTS } from "@/lib/site/more-prompts";

/**
 * 환경설정(MYH-232). .env 에 값이 있는 칸은 화면에 없으니 보내지도 않는다.
 * 봇 토큰 · Gemini 키는 비워 보내면 그대로 두고, 「지우기」 를 체크해야 지운다 -
 * 다시 보여 주지 않는 값이라 빈 칸이 「지우기」 로 읽히면 안 된다.
 */
export async function saveOutsideAction(formData: FormData) {
  await requireAdmin();
  // 돌아갈 서비스 칸. 정해 둔 것만
  const at = String(formData.get("anchor") ?? "");
  const anchor = ["telegram", "search", "gemini", "claude", "openai", "openclaw", "ai", "stats", "calibre", "kakao", "yes24", "nlk", "book-search"].includes(at) ? at : "settings";
  const back = (out: string) => `/admin/settings?out=${out}&at=${anchor}#${anchor}`;
  const sources = await configSources();
  const take = (name: SettingName, max: number) => {
    if (sources[name] === "env" || !formData.has(name)) return undefined;
    const value = String(formData.get(name) ?? "").trim();
    return value ? value.slice(0, max) : null;
  };

  const chatId = take("telegramChatId", 40);
  if (chatId && !/^-?\d{1,20}$/.test(chatId)) redirect(back("chat"));
  const dashboard = take("monitoringDashboard", 300);
  if (dashboard && !dashboard.startsWith("/")) redirect(back("dashboard"));

  // 다시 보여 주지 않는 값: 빈 칸은 「그대로」, 「지우기」 를 체크해야 지운다
  const secret = (name: SettingName, max: number) => {
    const value = take(name, max);
    if (value !== null) return value;
    return formData.get(`clear-${name}`) === "1" ? null : undefined;
  };
  const token = secret("telegramBotToken", 200);
  if (token && !/^\d{5,15}:[\w-]{20,}$/.test(token)) redirect(back("token"));
  const kakao = secret("kakaoRestKey", 100);
  if (kakao && !isKakaoKey(kakao)) redirect(back("kakao"));
  const yes24 = secret("yes24ApiKey", 200);
  if (yes24 && !isYes24Key(yes24)) redirect(back("yes24"));
  const nlk = secret("nlkCertKey", 200);
  if (nlk && !isNlkKey(nlk)) redirect(back("nlk"));
  const calibreUrl = take("calibreUrl", 300);
  if (calibreUrl && !/^https?:\/\/\S+$/.test(calibreUrl)) redirect(back("calibre"));
  const gemini = secret("geminiApiKey", 200);
  // 「AIza…」 꼴과 새 꼴(「AQ.…」, 점이 든다)이 다 있다
  if (gemini && !/^[\w.-]{20,200}$/.test(gemini)) redirect(back("gemini"));
  const claude = secret("anthropicApiKey", 300);
  if (claude && !/^sk-ant-[\w-]{20,}$/.test(claude)) redirect(back("claude"));
  const openai = secret("openaiApiKey", 300);
  if (openai && !/^sk-[\w-]{20,}$/.test(openai)) redirect(back("openai"));
  // 모델은 이름 꼴만 본다(목록 밖 새 모델도 .env 로는 쓸 수 있다)
  const model = (name: SettingName) => {
    const value = take(name, 80);
    if (value && !/^[\w.-]+$/.test(value)) redirect(back("model"));
    return value;
  };
  const geminiModel = model("geminiModel");
  const claudeModel = model("claudeModel");
  const openaiModel = model("openaiModel");
  const openaiListenModel = model("openaiListenModel");
  const openclawUrl = take("openclawUrl", 300);
  if (openclawUrl && !/^https?:\/\/\S+$/.test(openclawUrl)) redirect(back("openclaw"));
  const openclawAgent = take("openclawAgent", 64);
  if (openclawAgent && !/^[\w-]+$/.test(openclawAgent)) redirect(back("openclaw"));
  // IndexNow 열쇠는 주소에 그대로 들어간다. 정해진 글자만(MYH-257)
  const indexnowKey = take("indexnowKey", 128);
  if (indexnowKey && !/^[A-Za-z0-9-]{8,128}$/.test(indexnowKey)) redirect(back("indexnow"));
  const openclawChatAgent = take("openclawChatAgent", 64);
  if (openclawChatAgent && !/^[\w-]+$/.test(openclawChatAgent)) redirect(back("openclaw"));

  await saveConfig({
    telegramBotToken: token,
    telegramChatId: chatId,
    umamiWebsiteId: take("umamiWebsiteId", 80),
    googleSiteVerification: take("googleSiteVerification", 200),
    naverSiteVerification: take("naverSiteVerification", 200),
    bingSiteVerification: take("bingSiteVerification", 200),
    indexnowKey,
    monitoringDashboard: dashboard,
    geminiApiKey: gemini,
    geminiModel,
    anthropicApiKey: claude,
    claudeModel,
    openaiApiKey: openai,
    openaiModel,
    openaiListenModel,
    openclawUrl,
    openclawToken: secret("openclawToken", 500),
    openclawAgent,
    openclawChatAgent,
    kakaoRestKey: kakao,
    yes24ApiKey: yes24,
    nlkCertKey: nlk,
    calibreUrl,
    calibreUser: take("calibreUser", 100),
    calibrePassword: secret("calibrePassword", 200),
  });
  revalidatePath("/", "layout");
  revalidatePath("/admin/books");
  redirect(back("saved"));
}

/**
 * 기본 편집기(MYH-118). 사이트 정보 화면에 있다가 환경설정으로 옮겼다 - 방문자에게
 * 보이는 사이트 정보가 아니라 이 사이트를 어떻게 쓰는지의 설정이다.
 */
export async function saveEditorAction(formData: FormData) {
  await requireAdmin();
  // 모르는 값이면 비운다 - 비우면 기본 편집기다
  const value = formData.get("editor");
  const editor = isEditorKind(value) ? String(value) : null;
  await saveConfig({ editor });
  revalidatePath("/admin", "layout");
  redirect("/admin/settings?out=saved&at=writing#writing");
}

/**
 * 책 찾기 출처의 차례 · 사용(MYH-226). 폼이 보낸 차례(order)와 켠 것(on)을
 * 저장한다. ↑ · ↓ 단추(move=출처:up)로 한 칸씩 옮긴다 - 옮기면서 켜고 끈 것도
 * 함께 저장된다.
 */
export async function saveBookSourcesAction(formData: FormData) {
  await requireAdmin();
  const on = new Set(formData.getAll("on").map(String));
  let list = readSources(
    formData
      .getAll("order")
      .map(String)
      .map((s) => (on.has(s) ? s : `-${s}`))
      .join(","),
  );
  const [source, dir] = String(formData.get("move") ?? "").split(":");
  if (isBookSource(source) && (dir === "up" || dir === "down")) list = moveSource(list, source, dir);
  await saveConfig({ bookSources: writeSources(list) });
  revalidatePath("/admin/books");
  redirect("/admin/settings?out=saved&at=book-search#book-search");
}

/**
 * AI 엔진의 차례 · 사용(MYH-246). 책 찾기 출처와 같은 꼴 - 폼이 보낸 차례(order)와
 * 켠 것(on)을 저장하고, ↑ · ↓(move=엔진:up)로 한 칸씩 옮긴다.
 */
export async function saveAiEnginesAction(formData: FormData) {
  await requireAdmin();
  const on = new Set(formData.getAll("on").map(String));
  let list = readEngines(
    formData
      .getAll("order")
      .map(String)
      .map((e) => (on.has(e) ? e : `-${e}`))
      .join(","),
  );
  const [engine, dir] = String(formData.get("move") ?? "").split(":");
  if (isAiEngine(engine) && (dir === "up" || dir === "down")) list = moveEngine(list, engine, dir);
  await saveConfig({ aiEngines: writeEngines(list) });
  redirect("/admin/settings?out=saved&at=ai#ai");
}

/** 받아쓰기 엔진의 차례 · 사용(MYH-289). AI 엔진 차례와 같은 꼴 */
export async function saveListenEnginesAction(formData: FormData) {
  await requireAdmin();
  const on = new Set(formData.getAll("on").map(String));
  let list = readListenEngines(
    formData
      .getAll("order")
      .map(String)
      .map((e) => (on.has(e) ? e : `-${e}`))
      .join(","),
  );
  const [engine, dir] = String(formData.get("move") ?? "").split(":");
  if (isListenEngine(engine) && (dir === "up" || dir === "down")) list = moveEngine(list, engine, dir);
  await saveConfig({ listenEngines: writeEngines(list) });
  redirect("/admin/settings?out=saved&at=listen#listen");
}

/** 일마다 먼저 쓸 엔진(MYH-289). 비우면 차례대로 */
export async function saveTaskEnginesAction(formData: FormData) {
  await requireAdmin();
  const map: Partial<Record<AiTask, AiEngine>> = {};
  for (const task of TASK_NAMES) {
    const engine = formData.get(`task-${task}`);
    if (isAiEngine(engine)) map[task] = engine;
  }
  await saveConfig({ aiTaskEngines: writeTaskEngines(map) || null });
  redirect("/admin/settings?out=saved&at=tasks#tasks");
}

export type KeyTest = { ok: boolean; message: string };

/** 연결이 되면 모델 칸의 목록도 새로 받는다(MYH-300). 화면의 모델 칸이 새 목록을 보이게 */
async function renewList(engine: "claude" | "openai") {
  const r = await refreshModelCatalog({ force: true, only: engine });
  revalidatePath("/admin/settings");
  return r[engine] === "ok" ? " · 모델 목록을 새로 받았습니다" : " · 모델 목록은 지난 것을 씁니다";
}

/**
 * 키 연결 확인(MYH-289). 저장된 키로 모델 목록만 받아 본다 - 돈이 들지 않는다.
 * 키 값은 돌려주지 않는다
 */
export async function testAiKeyAction(engine: string): Promise<KeyTest> {
  await requireAdmin();
  const c = await siteConfig();
  // 회사가 돌려준 설명(영어)을 붙인다 - 크레딧 · 계정 보류처럼 까닭이 여러 가지다
  const fail = (status: number, detail = ""): KeyTest => ({
    ok: false,
    message:
      (status === 401 || status === 403
        ? `키가 맞지 않거나 권한이 없습니다(${status}).`
        : status === 429
          ? "요청 한도를 넘었습니다(429). 잠시 뒤 다시 해 보세요."
          : `연결하지 못했습니다(${status}).`) + (detail ? ` 「${detail}」` : ""),
  });
  try {
    if (engine === "gemini") {
      if (!c.geminiApiKey) return { ok: false, message: "저장된 키가 없습니다." };
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
        headers: { "x-goog-api-key": c.geminiApiKey },
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) return fail(res.status, await errorOf(res));
      const body = (await res.json()) as { models?: { name: string }[] };
      const names = (body.models ?? []).map((m) => m.name.replace(/^models\//, ""));
      const picked = modelOf("geminiModel", c.geminiModel);
      return {
        ok: true,
        message: `연결됨 · 모델 ${names.length}개${picked && !names.includes(picked) ? ` · 고른 모델 ${picked} 는 목록에 없습니다` : ""}`,
      };
    }
    if (engine === "claude") {
      if (!c.anthropicApiKey) return { ok: false, message: "저장된 키가 없습니다." };
      const r = await testClaudeKey(c.anthropicApiKey);
      if (!r.ok) return fail(r.status, r.message);
      const picked = modelOf("claudeModel", c.claudeModel);
      return {
        ok: true,
        message: `연결됨 · 모델 ${r.models.length}개${r.models.includes(picked) ? ` · ${picked} 사용 가능` : ` · 고른 모델 ${picked} 는 목록에 없습니다`}${await renewList("claude")}`,
      };
    }
    if (engine === "openai") {
      if (!c.openaiApiKey) return { ok: false, message: "저장된 키가 없습니다." };
      const r = await testOpenAiKey(c.openaiApiKey);
      if (!r.ok) return fail(r.status, r.message);
      const picked = [modelOf("openaiModel", c.openaiModel), modelOf("openaiListenModel", c.openaiListenModel)];
      const missing = picked.filter((m) => !r.models.includes(m));
      return {
        ok: true,
        message: `연결됨 · 모델 ${r.models.length}개 · ${
          missing.length ? `고른 모델 ${missing.join(", ")} 는 목록에 없습니다` : `${picked.join(", ")} 사용 가능`
        }${await renewList("openai")}`,
      };
    }
    if (engine === "openclaw") {
      if (!c.openclawUrl || !c.openclawToken) return { ok: false, message: "주소 · 토큰이 없습니다." };
      const res = await fetch(`${c.openclawUrl.replace(/\/+$/, "")}/v1/models`, {
        headers: { authorization: `Bearer ${c.openclawToken}` },
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      return res.ok ? { ok: true, message: "연결됨" } : fail(res.status);
    }
    return { ok: false, message: "모르는 엔진입니다." };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error && e.name === "TimeoutError" ? "15초 안에 답이 없습니다." : "연결하지 못했습니다.",
    };
  }
}

/**
 * 책 소개 요약 프롬프트(MYH-233). 비우거나 「처음 값으로」 면 지운다 - 코드의
 * 처음 값(DEFAULT_SUMMARY_PROMPT)을 쓴다.
 */
export async function saveSummaryPromptAction(formData: FormData) {
  await requireAdmin();
  const reset = formData.get("reset") === "1";
  const value = reset ? "" : String(formData.get("prompt") ?? "").trim().slice(0, 4000);
  const prompt = value && value !== DEFAULT_SUMMARY_PROMPT ? value : null;
  await saveConfig({ bookSummaryPrompt: prompt });
  redirect("/admin/settings?out=saved&at=summary#summary");
}

/**
 * 할 일 · 메모 판정 프롬프트(MYH-245). 비우거나 「처음 값으로」 면 지운다 - 코드의
 * 처음 값(DEFAULT_TODO_PROMPT)을 쓴다.
 */
export async function saveTodoPromptAction(formData: FormData) {
  await requireAdmin();
  const reset = formData.get("reset") === "1";
  const value = reset ? "" : String(formData.get("prompt") ?? "").trim().slice(0, 4000);
  const prompt = value && value !== DEFAULT_TODO_PROMPT ? value : null;
  await saveConfig({ todoAiPrompt: prompt });
  redirect("/admin/settings?out=saved&at=todo-prompt#todo-prompt");
}

/**
 * 글 요약 · 태그 프롬프트(MYH-249). 비우거나 「처음 값으로」 면 지운다 - 코드의
 * 처음 값(DEFAULT_POST_PROMPT)을 쓴다.
 */
export async function savePostPromptAction(formData: FormData) {
  await requireAdmin();
  const reset = formData.get("reset") === "1";
  const value = reset ? "" : String(formData.get("prompt") ?? "").trim().slice(0, 4000);
  const prompt = value && value !== DEFAULT_POST_PROMPT ? value : null;
  await saveConfig({ postAiPrompt: prompt });
  redirect("/admin/settings?out=saved&at=post-prompt#post-prompt");
}

/**
 * 일기 초안 프롬프트(MYH-250). 비우거나 「처음 값으로」 면 지운다 - 코드의
 * 처음 값(DEFAULT_DIARY_PROMPT)을 쓴다.
 */
export async function saveDiaryPromptAction(formData: FormData) {
  await requireAdmin();
  const reset = formData.get("reset") === "1";
  const value = reset ? "" : String(formData.get("prompt") ?? "").trim().slice(0, 4000);
  const prompt = value && value !== DEFAULT_DIARY_PROMPT ? value : null;
  await saveConfig({ diaryAiPrompt: prompt });
  redirect("/admin/settings?out=saved&at=diary-prompt#diary-prompt");
}

/** 그 밖의 프롬프트(책 MYH-251 · 스팸 MYH-252). 처음 값과 같거나 비우면 지운다 */
export async function saveMorePromptAction(formData: FormData) {
  await requireAdmin();
  const key = String(formData.get("name"));
  const name = key in MORE_PROMPTS ? (key as keyof typeof MORE_PROMPTS) : null;
  if (!name) redirect("/admin/settings");
  const { fallback, id: anchor } = MORE_PROMPTS[name];
  const reset = formData.get("reset") === "1";
  const value = reset ? "" : String(formData.get("prompt") ?? "").trim().slice(0, 4000);
  await saveConfig({ [name]: value && value !== fallback ? value : null });
  redirect(`/admin/settings?out=saved&at=${anchor}#${anchor}`);
}

/** 회의 받아쓰기(MYH-265). 끄면 지운다 - 처음 값이 끔이다 */
export async function saveMeetingAiAction(formData: FormData) {
  await requireAdmin();
  const sources = await configSources();
  // 호출어(MYH-267). .env 에 있으면 화면 값은 보지 않는다
  const wake = String(formData.get("wake") ?? "").trim().slice(0, 200);
  // 용어집(MYH-287)
  const glossary = String(formData.get("glossary") ?? "").trim().slice(0, 2000);
  await saveConfig({
    ...(sources.meetingAi === "env" ? {} : { meetingAi: formData.get("on") === "1" ? "on" : null }),
    ...(sources.meetingWakeWords === "env" || !formData.has("wake") ? {} : { meetingWakeWords: wake || null }),
    ...(sources.meetingGlossary === "env" || !formData.has("glossary") ? {} : { meetingGlossary: glossary || null }),
    // 끝나면 전체 녹음으로 다시 받아쓰기(MYH-287). 체크박스라 꺼져 있으면 안 실려 온다
    ...(sources.meetingRelisten === "env" ? {} : { meetingRelisten: formData.get("relisten") === "1" ? "on" : null }),
    // 끝나면 오픈클로가 대본 다듬기(MYH-287)
    ...(sources.meetingPolish === "env" ? {} : { meetingPolish: formData.get("polish") === "1" ? "on" : null }),
  });
  redirect("/admin/settings?out=saved&at=meeting-ai#meeting-ai");
}

/** AI 비서(MYH-260). 끄면 지운다 - 처음 값이 끔이다 */
export async function saveAssistantAction(formData: FormData) {
  await requireAdmin();
  await saveConfig({ aiAssistant: formData.get("on") === "1" ? "on" : null });
  redirect("/admin/settings?out=saved&at=ai-assistant#ai-assistant");
}

/** 할 일 · 일정 미리 알림(MYH-258). 끄면 지운다 - 처음 값이 끔이다 */
export async function saveRemindersAction(formData: FormData) {
  await requireAdmin();
  await saveConfig({ telegramReminders: formData.get("on") === "1" ? "on" : null });
  redirect("/admin/settings?out=saved&at=reminders#reminders");
}

/** 나만 보는 글을 AI 로 보내기(MYH-250). 끄면 지운다 - 처음 값이 끔이다 */
export async function saveDiaryAiAction(formData: FormData) {
  await requireAdmin();
  await saveConfig({ diaryAi: formData.get("on") === "1" ? "on" : null });
  redirect("/admin/settings?out=saved&at=diary-ai#diary-ai");
}

/** MCP 서버(MYH-301). 끄면 지운다 - 처음 값이 끔이다 */
export async function saveMcpAction(formData: FormData) {
  await requireAdmin();
  await saveConfig({ mcpServer: formData.get("on") === "1" ? "on" : null });
  redirect("/admin/settings?out=saved&at=mcp#mcp");
}

/** MCP 서버에 OAuth 로 연결된 앱 끊기(MYH-301). 그 앱의 토큰은 바로 못 쓴다 */
export async function revokeMcpGrantAction(formData: FormData) {
  await requireAdmin();
  const id = Number(formData.get("id"));
  if (Number.isSafeInteger(id) && id > 0) await revokeGrant(id);
  redirect("/admin/settings?out=revoked&at=mcp#mcp");
}

/**
 * 홈페이지 API 토큰(MYH-247). 새로 만들면 예전 것은 못 쓴다. 토큰은 돌려주어
 * 화면에 한 번만 보이고, 저장은 sha256 만 한다.
 */
export async function createApiTokenAction(
  _prev: { token: string | null },
): Promise<{ token: string | null }> {
  await requireAdmin();
  const token = newToken();
  await saveConfig({ apiTokenHash: hashToken(token) });
  return { token };
}

export async function deleteApiTokenAction() {
  await requireAdmin();
  await saveConfig({ apiTokenHash: null });
  redirect("/admin/settings?out=deleted&at=api#api");
}
