import { describe, expect, it } from "vitest";
import {
  choicesFor,
  claudeChoices,
  claudeEnough,
  openAiListenChoices,
  openAiTextChoices,
  parseClaude,
  type AnthropicModel,
  type ModelCatalog,
} from "@/lib/ai/model-catalog";
import { isStale, parseCatalog } from "@/lib/ai/model-catalog-store";
import { hasPrice, priceNote } from "@/lib/ai/prices";
import { MODEL_CHOICES } from "@/lib/ai/engines";

// Anthropic 은 최신순으로 준다(2026-12-22 에 받은 목록에서)
const claude = (id: string, name: string, line = id.split("-")[1], extra: Partial<AnthropicModel> = {}) => ({
  id,
  display_name: name,
  line,
  lifecycle: "active",
  deprecated_at: null,
  ...extra,
});
const ANTHROPIC: AnthropicModel[] = [
  claude("claude-sonnet-5-6", "Claude Sonnet 5.6"),
  claude("claude-opus-5-6", "Claude Opus 5.6"),
  claude("claude-fable-5-2", "Claude Fable 5.2"),
  claude("claude-haiku-5-5", "Claude Haiku 5.5"),
  claude("claude-sonnet-5-5", "Claude Sonnet 5.5"),
  claude("claude-opus-5-5", "Claude Opus 5.5"),
  claude("claude-fable-5-1", "Claude Fable 5.1"),
  claude("claude-opus-5", "Claude Opus 5"),
  claude("claude-sonnet-5", "Claude Sonnet 5"),
  claude("claude-opus-4-8", "Claude Opus 4.8"),
  claude("claude-opus-4-5-20251101", "Claude Opus 4.5"),
  claude("claude-haiku-4-5-20251001", "Claude Haiku 4.5"),
];

const OPENAI = [
  "gpt-6-luna",
  "gpt-6-luna-healthcare",
  "gpt-5.6-luna",
  "gpt-6.1-terra",
  "gpt-5.6-terra",
  "gpt-6-sol",
  "gpt-6.1-sol",
  "gpt-6.2-sol",
  "gpt-6.2-sol-healthcare",
  "gpt-6.2-astra",
  "gpt-6.3-astra",
  "gpt-6-astra",
  "gpt-5.5",
  "gpt-4o",
  "gpt-4o-mini-transcribe",
  "gpt-4o-mini-transcribe-2025-12-15",
  "gpt-4o-mini-transcribe-2025-03-20",
  "gpt-4o-transcribe",
  "gpt-4o-transcribe-diarize",
  "gpt-live-transcribe",
  "gpt-realtime-whisper",
  "gpt-transcribe",
  "whisper-1",
  "tts-1",
].map((id, i) => ({
  id,
  created: id === "gpt-transcribe" ? 2_000_000_000 : 1_700_000_000 + i,
  shutdown_date: id.startsWith("gpt-4o-mini-transcribe") ? "2027-02-26" : null,
}));

const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe("Claude 모델 목록(MYH-300)", () => {
  it("새 모델이 보이고 계열마다 최신 · 직전 두 버전만 남는다", () => {
    expect(ids(claudeChoices(ANTHROPIC))).toEqual([
      "claude-haiku-5-5",
      "claude-haiku-4-5-20251001",
      "claude-sonnet-5-6",
      "claude-sonnet-5-5",
      "claude-opus-5-6",
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-fable-5-1",
    ]);
  });

  it("이름은 「Claude」 를 떼고, 단가를 모르면 「비용 추정 불가」", () => {
    const list = claudeChoices(ANTHROPIC);
    expect(list.find((c) => c.id === "claude-opus-5-5")?.label).toBe("Opus 5.5 (가장 정확, 비쌈 · $4 / $20)");
    expect(list.find((c) => c.id === "claude-opus-5-6")?.label).toBe("Opus 5.6 (가장 정확, 비쌈 · 비용 추정 불가)");
  });

  it("같은 버전의 별칭과 날짜 스냅샷은 하나로, 별칭을 남긴다", () => {
    const list = claudeChoices([
      claude("claude-sonnet-5-6-20261221", "Claude Sonnet 5.6"),
      claude("claude-sonnet-5-6", "Claude Sonnet 5.6"),
      claude("claude-sonnet-5-5", "Claude Sonnet 5.5"),
    ]);
    expect(ids(list)).toEqual(["claude-sonnet-5-6", "claude-sonnet-5-5"]);
  });

  it("버전 차례는 받은 차례가 아니라 버전으로(5 < 5.5 < 5.6)", () => {
    const list = claudeChoices([
      claude("claude-opus-5", "Claude Opus 5"),
      claude("claude-opus-5-6", "Claude Opus 5.6"),
      claude("claude-opus-5-5", "Claude Opus 5.5"),
    ]);
    expect(ids(list)).toEqual(["claude-opus-5-6", "claude-opus-5-5"]);
  });

  it("지원하지 않는 계열 · 지원 종료 예정 모델은 뺀다", () => {
    const list = claudeChoices([
      claude("claude-mythos-1", "Claude Mythos 1", "mythos"),
      claude("claude-opus-5-6", "Claude Opus 5.6"),
      claude("claude-opus-5-5", "Claude Opus 5.5", "opus", { deprecated_at: "2026-12-01T00:00:00Z" }),
      claude("claude-opus-5", "Claude Opus 5", "opus", { lifecycle: "deprecated" }),
      claude("claude-opus-4-8", "Claude Opus 4.8"),
    ]);
    expect(ids(list)).toEqual(["claude-opus-5-6", "claude-opus-4-8"]);
  });

  it("parseClaude 는 이름에서 버전 · 스냅샷을 읽는다", () => {
    expect(parseClaude({ id: "claude-opus-4-5-20251101" })).toMatchObject({ line: "opus", version: [4, 5], snapshot: true });
    expect(parseClaude({ id: "claude-opus-5" })).toMatchObject({ version: [5], snapshot: false });
    expect(parseClaude({ id: "gpt-6-luna" })).toBeNull();
  });

  it("계열마다 두 버전을 다 모으면 다음 쪽을 받지 않는다", () => {
    expect(claudeEnough(ANTHROPIC.slice(0, 7))).toBe(false); // haiku 가 하나뿐
    expect(claudeEnough(ANTHROPIC)).toBe(true);
  });
});

describe("OpenAI 모델 목록(MYH-300)", () => {
  it("글 모델: 계열마다 두 버전, 갈래(-healthcare) · 옛 이름(gpt-5.5)은 뺀다", () => {
    expect(ids(openAiTextChoices(OPENAI))).toEqual([
      "gpt-6-luna",
      "gpt-5.6-luna",
      "gpt-6.1-terra",
      "gpt-5.6-terra",
      "gpt-6.2-sol",
      "gpt-6.1-sol",
      "gpt-6.3-astra",
      "gpt-6.2-astra",
    ]);
  });

  it("받은 차례를 믿지 않는다 - 뒤섞어도 같다", () => {
    const shuffled = [...OPENAI].reverse();
    expect(ids(openAiTextChoices(shuffled))).toEqual(ids(openAiTextChoices(OPENAI)));
  });

  it("받아쓰기 모델은 글 모델과 따로. diarize · live · realtime 은 빼고 스냅샷은 하나로", () => {
    const listen = ids(openAiListenChoices(OPENAI));
    expect(listen).toEqual(["gpt-transcribe", "gpt-4o-transcribe", "gpt-4o-mini-transcribe"]);
    expect(ids(openAiTextChoices(OPENAI)).some((id) => id.includes("transcribe"))).toBe(false);
  });

  it("단가를 아는 모델은 값을, 모르면 「비용 추정 불가」 를 붙인다", () => {
    const text = openAiTextChoices(OPENAI);
    expect(text.find((c) => c.id === "gpt-6.2-sol")?.label).toBe("GPT-6.2 Sol (균형 · $2 / $10)");
    expect(text.find((c) => c.id === "gpt-6.3-astra")?.label).toBe("GPT-6.3 Astra (가장 정확, 비쌈 · 비용 추정 불가)");
    expect(openAiListenChoices(OPENAI)[0].label).toBe("gpt-transcribe ($0.0045/분)");
  });

  it("종료일이 잡힌 모델은 날짜를 붙이고, 지난 모델은 뺀다", () => {
    const before = openAiListenChoices(OPENAI, Date.parse("2026-12-22"));
    expect(before.find((c) => c.id === "gpt-4o-mini-transcribe")?.label).toBe(
      "gpt-4o-mini-transcribe (2027-02-26 종료 · $0.003/분)",
    );
    const after = openAiListenChoices(OPENAI, Date.parse("2027-02-27"));
    expect(ids(after)).toEqual(["gpt-transcribe", "gpt-4o-transcribe"]);
  });
});

describe("칸마다 보일 목록(MYH-300)", () => {
  const catalog: ModelCatalog = {
    claude: { at: "2026-12-22T00:00:00Z", models: claudeChoices(ANTHROPIC) },
    openai: { at: "2026-12-22T00:00:00Z", text: openAiTextChoices(OPENAI), listen: openAiListenChoices(OPENAI) },
  };

  it("받아온 목록이 있으면 그것을 쓴다", () => {
    expect(ids(choicesFor("claudeModel", catalog))).toContain("claude-opus-5-6");
    expect(ids(choicesFor("openaiModel", catalog))).toContain("gpt-6.3-astra");
  });

  it("받은 적이 없으면 코드의 목록을 쓴다", () => {
    expect(choicesFor("claudeModel", {})).toEqual(MODEL_CHOICES.claudeModel);
    expect(choicesFor("openaiListenModel", {})).toEqual(MODEL_CHOICES.openaiListenModel);
    expect(choicesFor("geminiModel", catalog)).toEqual(MODEL_CHOICES.geminiModel);
  });

  it("고른 모델이 최신 두 버전에서 빠져도 목록에 남긴다", () => {
    const list = choicesFor("claudeModel", catalog, "claude-opus-4-8");
    expect(list[0]).toEqual({ id: "claude-opus-4-8", label: "claude-opus-4-8 (지금 고른 모델)" });
    const known = choicesFor("openaiModel", catalog, "gpt-6.2-astra");
    expect(ids(known).filter((id) => id === "gpt-6.2-astra")).toHaveLength(1);
  });

  it("처음 값(코드의 첫 모델)도 빠지지 않는다 - 처음 값이 바뀌지 않게", () => {
    const onlyNew: ModelCatalog = { claude: { at: "x", models: [{ id: "claude-opus-5-6", label: "Opus 5.6" }] } };
    expect(ids(choicesFor("claudeModel", onlyNew))).toEqual(["claude-haiku-5-5", "claude-opus-5-6"]);
  });
});

describe("저장한 목록(MYH-300)", () => {
  it("꼴이 틀린 JSON 은 버린다", () => {
    expect(parseCatalog(null)).toEqual({});
    expect(parseCatalog("{")).toEqual({});
    expect(parseCatalog(JSON.stringify({ claude: { at: "x", models: [{ id: 1 }] } }))).toEqual({});
    const ok = { claude: { at: "x", models: [{ id: "a", label: "A" }] } };
    expect(parseCatalog(JSON.stringify(ok))).toEqual(ok);
  });

  it("하루가 지나면 오래된 것으로 본다", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect(isStale(undefined, now)).toBe(true);
    expect(isStale("2026-12-22T00:00:00Z", now)).toBe(false);
    expect(isStale("2026-12-21T11:00:00Z", now)).toBe(true);
  });

  it("단가를 모르는 모델을 가린다", () => {
    expect(hasPrice("claude", "claude-opus-5-5")).toBe(true);
    expect(hasPrice("claude", "claude-opus-5-6")).toBe(false);
    expect(hasPrice("openai", "gpt-transcribe")).toBe(true);
    expect(hasPrice("gemini", "gemini-flash-latest")).toBe(true);
    expect(priceNote("claude", "toString")).toBe("비용 추정 불가");
  });
});
