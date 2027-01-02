import { z } from "zod";
import {
  completeTodo,
  createDraft,
  createMemo,
  createTodo,
  eventList,
  meetingDetail,
  meetingList,
  memoList,
  todoList,
} from "@/lib/api/my-space";
import type { McpTool } from "@/lib/mcp/protocol";
import { todayInSeoul } from "@/lib/profile/resume-sections";

/**
 * MCP 서버(MYH-301)가 내는 도구들. 하는 일은 홈페이지 API(`/api/v1/…`)와 같고
 * (lib/api/my-space.ts 를 함께 쓴다), 남은 할 일 끝내기가 더 있다. 지우기 · 고치기 ·
 * 공개는 없다.
 *
 * AI 는 이름과 설명만 보고 도구를 고른다. 설명에는 언제 쓰는지, 날짜 꼴, 돌려주는 것을 적는다.
 */

const DAY = "YYYY-MM-DD(한국 날짜)";
const TIME = "HH:MM(24시, 한국 시각)";

type Made = Record<string, unknown> | null;

/** 도구 하나. 입력은 zod 로 적고, AI 에게는 JSON Schema 로 보여 준다 */
function tool<S extends z.ZodObject>(def: {
  name: string;
  title: string;
  description: string;
  input: S;
  /** 읽기만 하는가 */
  readOnly: boolean;
  /** 같은 값으로 다시 불러도 결과가 같은가(쓰는 도구만) */
  idempotent?: boolean;
  run(args: z.infer<S>): Promise<Made>;
}): McpTool {
  // 방언 표시($schema)는 뺀다 - 없으면 2020-12 로 읽는 것이 표준이라 뜻이 같고 목록이 짧아진다
  const schema: Record<string, unknown> = { ...z.toJSONSchema(def.input) };
  delete schema.$schema;
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    inputSchema: { ...schema, type: "object" },
    annotations: def.readOnly
      ? { readOnlyHint: true, openWorldHint: false }
      : {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: def.idempotent === true,
          openWorldHint: false,
        },
    async run(args) {
      const parsed = def.input.safeParse(args);
      if (!parsed.success) {
        const why = parsed.error.issues.map((i) => `${i.path.join(".") || "입력"}: ${i.message}`).join("; ");
        return { text: `입력이 맞지 않습니다 - ${why}`, isError: true };
      }
      const made = await def.run(parsed.data);
      if (made === null) return { text: "찾지 못했습니다.", isError: true };
      if (typeof made.error === "string") return { text: made.error, isError: true };
      return { text: JSON.stringify(made) };
    },
  };
}

export const MCP_TOOLS: McpTool[] = [
  tool({
    name: "list_todos",
    title: "할 일 목록",
    description:
      "홈페이지 주인의 할 일을 읽는다. 남은 할 일(open, 마감이 이른 것부터)과 오늘 날짜(today)를 돌려준다. " +
      "includeDone 을 true 로 주면 끝낸 것 최근 30개(done)도 함께 준다. 끝낼 때 쓰는 번호가 id 다.",
    input: z.object({
      includeDone: z.boolean().optional().describe("끝낸 할 일도 볼지. 비우면 남은 것만"),
    }),
    readOnly: true,
    async run({ includeDone }) {
      const { open, done } = await todoList();
      return { today: todayInSeoul(), open, ...(includeDone ? { done } : {}) };
    },
  }),
  tool({
    name: "add_todo",
    title: "할 일 넣기",
    description:
      "할 일 하나를 넣는다. 날짜 · 시각을 알면 title 과 함께 dueOn · startTime 등을 따로 준다. " +
      "「내일 오후 3시 치과」 처럼 문장만 있으면 text 에 그대로 넣는다 - 서버가 한국 시각 기준으로 날짜 · 시각을 읽는다. " +
      "title 과 text 가운데 하나는 꼭 준다. 넣은 할 일의 id 와 읽은 날짜를 돌려준다.",
    input: z.object({
      title: z.string().max(8000).optional().describe("할 일 제목. 날짜 · 시각을 아래 칸에 따로 줄 때 쓴다"),
      text: z.string().max(8000).optional().describe("날짜 · 시각이 섞인 문장. title 이 없을 때만 쓴다"),
      startOn: z.string().optional().describe(`시작일 ${DAY}`),
      dueOn: z.string().optional().describe(`마감일 ${DAY}. 하루짜리 일은 이것만 준다`),
      startTime: z.string().optional().describe(`시작 시각 ${TIME}`),
      endTime: z.string().optional().describe(`끝 시각 ${TIME}`),
    }),
    readOnly: false,
    run: (args) => createTodo(args),
  }),
  tool({
    name: "complete_todo",
    title: "할 일 끝내기",
    description:
      "남은 할 일 하나를 끝낸 것으로 표시한다. id 는 list_todos 가 준 번호다 - 제목으로 어림하지 말고 먼저 목록에서 확인한다. " +
      "지우는 것이 아니라서 화면에서 되돌릴 수 있다.",
    input: z.object({ id: z.number().int().positive().describe("끝낼 할 일의 id") }),
    readOnly: false,
    idempotent: true,
    run: ({ id }) => completeTodo(id),
  }),
  tool({
    name: "list_memos",
    title: "메모 목록",
    description: "최근 메모를 새것부터 읽는다. 메모마다 id · 글(text) · 적은 시각(createdAt)을 돌려준다.",
    input: z.object({
      limit: z.number().int().min(1).max(100).optional().describe("몇 개까지. 비우면 20"),
    }),
    readOnly: true,
    run: ({ limit }) => memoList(limit),
  }),
  tool({
    name: "add_memo",
    title: "메모 넣기",
    description: "메모 하나를 적는다. 할 일이 아닌 생각 · 기록 · 링크를 남길 때 쓴다. 넣은 메모의 id 를 돌려준다.",
    input: z.object({ text: z.string().min(1).max(8000).describe("적을 글") }),
    readOnly: false,
    run: ({ text }) => createMemo(text),
  }),
  tool({
    name: "list_events",
    title: "일정 보기",
    description:
      "구글 캘린더 일정을 읽는다(읽기 전용, 일정을 넣을 수는 없다). from 부터 days 일 동안의 일정을 시작 순서로 돌려준다. " +
      "종일 일정은 start · end 가 날짜이고, 그 밖에는 ISO 시각(UTC)이다.",
    input: z.object({
      from: z.string().optional().describe(`시작 날짜 ${DAY}. 비우면 오늘`),
      days: z.number().int().min(1).max(62).optional().describe("며칠 동안. 비우면 7"),
    }),
    readOnly: true,
    async run({ from, days }) {
      return { today: todayInSeoul(), ...(await eventList(from, days)) };
    },
  }),
  tool({
    name: "save_draft",
    title: "글 초안 넣기",
    description:
      "블로그 글(post)이나 짧은 글(note)의 초안을 임시저장으로 넣는다. 공개되지 않는다 - 공개는 주인이 관리 화면에서 한다. " +
      "본문은 마크다운이다. 블로그 글은 title 이 꼭 있어야 하고, 짧은 글의 제목은 본문 첫 줄이 된다.",
    input: z.object({
      kind: z.enum(["post", "note"]).describe("post 는 블로그 글, note 는 짧은 글"),
      title: z.string().max(200).optional().describe("제목. 블로그 글이면 꼭 준다"),
      content: z.string().min(1).max(200_000).describe("본문(마크다운)"),
      tags: z.array(z.string()).max(20).optional().describe("태그"),
    }),
    readOnly: false,
    run: (args) => createDraft(args),
  }),
  tool({
    name: "list_meetings",
    title: "회의 목록",
    description:
      "녹음해 받아쓴 회의를 최근 것부터 읽는다. 회의마다 id · 제목 · 시작과 끝 시각 · 요약이 있는지(hasSummary)를 돌려준다. " +
      "요약 · 회의록 · 대본은 get_meeting 으로 읽는다.",
    input: z.object({
      limit: z.number().int().min(1).max(100).optional().describe("몇 개까지. 비우면 20"),
    }),
    readOnly: true,
    run: ({ limit }) => meetingList(limit),
  }),
  tool({
    name: "get_meeting",
    title: "회의 하나 읽기",
    description:
      "회의 하나의 요약(summary) · 회의록(minutes) · 대본(transcript)을 읽는다. id 는 list_meetings 가 준 번호다. " +
      "대본은 길 수 있으니, 요약이나 회의록으로 충분하면 그것을 먼저 쓴다.",
    input: z.object({ id: z.number().int().positive().describe("회의의 id") }),
    readOnly: true,
    run: ({ id }) => meetingDetail(id),
  }),
];

/** AI 에게 주는 서버 안내 */
export const MCP_INSTRUCTIONS =
  "이 서버는 개인 홈페이지 주인의 개인 공간이다: 할 일 · 메모 · 구글 캘린더 일정 · 회의 기록 · 글 초안. " +
  "날짜는 한국 시각(Asia/Seoul) 기준 YYYY-MM-DD, 시각은 HH:MM(24시)로 주고받는다. " +
  "지우기 · 고치기 · 공개는 할 수 없다. 넣거나 끝낸 것은 주인이 관리 화면에서 되돌릴 수 있다.";
