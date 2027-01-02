import { revalidatePath } from "next/cache";
import { getDb, posts } from "@/lib/db";
import { upcomingEvents } from "@/lib/my-space/calendar";
import { parseDay } from "@/lib/my-space/diary-calendar";
import { getMeeting, listMeetings } from "@/lib/my-space/meetings";
import { addMemo, listMemos } from "@/lib/my-space/memos";
import { parseTime, withTimeDay } from "@/lib/my-space/todo-dates";
import { readNewTodo } from "@/lib/my-space/todo-read";
import { addTodo, listTodos, setTodoDone } from "@/lib/my-space/todos";
import { noteTitle } from "@/lib/posts/notes";
import { todayInSeoul } from "@/lib/profile/resume-sections";

/**
 * 홈페이지 API(`/api/v1/…`, MYH-247)와 MCP 서버(`/api/mcp`, MYH-301)가 함께 쓰는 일.
 * 두 길이 같은 것을 같은 꼴로 내도록 여기 한 곳에 둔다. 누가 불렀는지(토큰 확인)는
 * 부르는 쪽이 본다. 넣을 수 없는 값이면 `{ error }` 를 돌려준다.
 */

type Body = Record<string, unknown> | null | undefined;

/** 개수. 숫자가 아니면 처음 값, 1 ~ max 로 맞춘다 */
function count(value: unknown, fallback: number, max: number) {
  return Math.min(Math.max(Number(value) || fallback, 1), max);
}

/** 남은 할 일(마감이 이른 것부터)과 끝낸 것 최근 30개 */
export async function todoList() {
  const { open, done } = await listTodos();
  const view = (t: (typeof open)[number]) => ({
    id: t.id,
    title: t.title,
    startOn: t.startOn,
    dueOn: t.dueOn,
    startTime: t.startTime,
    endTime: t.endTime,
    source: t.source,
    doneAt: t.doneAt,
  });
  return { open: open.map(view), done: done.map(view) };
}

/**
 * 할 일 넣기. `{ text }` 또는 `{ title, startOn?, dueOn?, startTime?, endTime? }`.
 * title 을 주면 그대로, text 만 주면 글에서 날짜 · 시각을 읽는다(할 일 화면과 같다)
 */
export async function createTodo(body: Body) {
  const text = String(body?.title ?? body?.text ?? "").trim().slice(0, 8000);
  if (!text) return { error: "title 이나 text 가 필요합니다" };
  const picked = withTimeDay(
    {
      startOn: parseDay(body?.startOn),
      dueOn: parseDay(body?.dueOn),
      startTime: parseTime(body?.startTime),
      endTime: parseTime(body?.endTime),
    },
    todayInSeoul(),
  );
  const fields = {
    startOn: picked.startOn,
    dueOn: picked.dueOn,
    startTime: picked.startTime ?? null,
    endTime: picked.endTime ?? null,
  };
  const read = body?.title ? { title: text, ...fields } : await readNewTodo(text, fields);
  const { title, ...when } = read;
  const id = await addTodo(title, { ...when, source: "api" });
  revalidatePath("/admin/todos");
  return { id, title, ...when };
}

/** 남은 할 일 하나를 끝낸다. 번호는 todoList 의 id */
export async function completeTodo(value: unknown) {
  const id = Number(value);
  const { open } = await listTodos();
  const todo = open.find((t) => t.id === id);
  if (!todo) return { error: `남은 할 일에 ${String(value)}번이 없습니다` };
  await setTodoDone(id, true);
  revalidatePath("/admin/todos");
  return { id, title: todo.title, done: true };
}

/** 최근 메모(처음 20개, 최대 100) */
export async function memoList(limit: unknown) {
  const rows = (await listMemos()).slice(0, count(limit, 20, 100));
  return {
    memos: rows.map((m) => ({ id: m.id, text: m.content, source: m.source, createdAt: m.createdAt })),
  };
}

export async function createMemo(value: unknown) {
  const text = String(value ?? "").trim().slice(0, 8000);
  if (!text) return { error: "text 가 필요합니다" };
  const id = await addMemo(text, "api");
  revalidatePath("/admin/memos");
  return { id };
}

/** 구글 캘린더 일정. from(비우면 오늘)부터 days 일(처음 7, 최대 62). 읽기만 한다 */
export async function eventList(fromValue: unknown, daysValue: unknown) {
  const day = parseDay(fromValue) ?? todayInSeoul();
  const days = count(daysValue, 7, 62);
  const from = new Date(`${day}T00:00:00+09:00`);
  const to = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
  const { events, failed } = await upcomingEvents(from, to);
  return {
    from: day,
    days,
    failedCalendars: failed,
    events: events.map((e) => ({
      title: e.title,
      location: e.location,
      allDay: e.allDay,
      start: e.allDay ? e.startDay : e.start.toISOString(),
      end: e.allDay ? e.endDay : e.end.toISOString(),
      calendar: e.calendar,
    })),
  };
}

/**
 * 글 초안. 임시저장으로만 넣는다 - 공개는 사람이 관리 화면에서 한다.
 * `{ kind: "post" | "note", title?, content, tags?: string[] }`
 */
export async function createDraft(body: Body) {
  const kind = body?.kind === "note" ? "note" : "post";
  const content = String(body?.content ?? "").trim().slice(0, 200_000);
  const title = String(body?.title ?? "").trim().slice(0, 200);
  if (!content) return { error: "content 가 필요합니다" };
  if (kind === "post" && !title) return { error: "블로그 글은 title 이 필요합니다" };
  const tags = Array.isArray(body?.tags)
    ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20)
    : [];
  const [row] = await getDb()
    .insert(posts)
    // 짧은 글의 제목은 본문 첫 줄이다(관리 화면과 같게)
    .values({ kind, title: kind === "note" ? noteTitle(content) : title, content, tags, published: false })
    .returning({ id: posts.id });
  revalidatePath(kind === "note" ? "/admin/notes" : "/admin/posts");
  return { id: row.id, kind, published: false };
}

/** 최근 회의부터(처음 20개, 최대 100). 요약 · 대본은 meetingDetail */
export async function meetingList(limit: unknown) {
  const rows = (await listMeetings()).slice(0, count(limit, 20, 100));
  return {
    meetings: rows.map((m) => ({
      id: m.id,
      title: m.title,
      startedAt: m.startedAt,
      endedAt: m.endedAt,
      source: m.source,
      chunks: m.chunks,
      hasSummary: m.hasSummary,
    })),
  };
}

/** 회의 하나: 제목 · 요약 · 회의록 · 대본(조각을 차례대로 이은 글) · 오픈클로에 맡긴 결과. 없으면 null */
export async function meetingDetail(value: unknown) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const m = await getMeeting(id);
  if (!m) return null;
  return {
    id: m.id,
    title: m.title,
    startedAt: m.startedAt,
    endedAt: m.endedAt,
    source: m.source,
    summary: m.summary,
    minutes: m.minutes,
    transcript: m.chunks.map((c) => c.text).filter(Boolean).join("\n"),
    handoff: m.handoff,
  };
}
