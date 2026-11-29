import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Container from "@/components/Container";
import DeleteButton from "@/components/admin/DeleteButton";
import {
  addTodoAction,
  clearDoneAction,
  deleteTodoAction,
  saveTodoAction,
  toggleTodoAction,
} from "@/app/admin/todos/actions";
import { isAdmin } from "@/lib/security/auth";
import { todayInSeoul } from "@/lib/profile/resume-sections";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import { listTodos } from "@/lib/my-space/todos";
import { rangeLabel, rangeState, seoulTime } from "@/lib/my-space/todo-dates";
import SubmitButton from "@/components/SubmitButton";

export const metadata: Metadata = {
  title: "할 일",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const field =
  "rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40";
const button =
  "rounded-lg border border-border px-2.5 py-1 text-xs transition-colors hover:bg-foreground/5";
const primary =
  "rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90";

/**
 * 기간 칸 둘(MYH-228)과 시각 칸 둘(MYH-245). 더하기 · 고치기가 같이 쓴다. 시각만
 * 넣고 날을 비우면 오늘 할 일이 된다
 */
function RangeInputs({
  startOn,
  dueOn,
  startTime,
  endTime,
  edit = false,
}: {
  startOn?: string | null;
  dueOn?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  edit?: boolean;
}) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <input
        type="date"
        name="startOn"
        defaultValue={startOn ?? ""}
        aria-label={edit ? "시작일 고치기" : "시작일"}
        title="시작일"
        className={field}
      />
      <span aria-hidden className="text-muted">
        ~
      </span>
      <input
        type="date"
        name="dueOn"
        defaultValue={dueOn ?? ""}
        aria-label={edit ? "마감일 고치기" : "마감일"}
        title="마감일"
        className={field}
      />
      <input
        type="time"
        name="startTime"
        defaultValue={startTime ?? ""}
        aria-label={edit ? "시작 시각 고치기" : "시작 시각"}
        title="시작 시각. 날을 비우면 오늘"
        className={field}
      />
      <span aria-hidden className="text-muted">
        ~
      </span>
      <input
        type="time"
        name="endTime"
        defaultValue={endTime ?? ""}
        aria-label={edit ? "끝 시각 고치기" : "끝 시각"}
        title="끝 시각"
        className={field}
      />
    </span>
  );
}

/** 처지마다 앞에 붙는 말과 색 */
const STATE_STYLE = {
  late: ["넘김 · ", "font-medium text-red-600 dark:text-red-400"],
  today: ["오늘 · ", "font-medium text-amber-700 dark:text-amber-400"],
  ongoing: ["", "text-emerald-700 dark:text-emerald-400"],
  upcoming: ["", "text-muted"],
  plain: ["", "text-muted"],
} as const;

/**
 * 할 일(MYH-217). 체크리스트다. 기간(시작일 ~ 마감일, MYH-228)은 골라서 붙인다. 텔레그램 봇에게
 * 「할일 우유 사기」 처럼 보내도 여기에 들어온다(빠른 메모와 같은 길).
 */
export default async function TodosPage() {
  if (!(await isAdmin())) redirect("/admin");
  if (!hasSecretKey()) notFound();

  const today = todayInSeoul();
  const now = seoulTime();
  const { open, done } = await listTodos();

  return (
    <Container>
      <h1 className="text-2xl font-semibold tracking-tight">할 일</h1>
      <p className="mt-3 text-sm text-muted">
        텔레그램 봇에게 「할일 우유 사기」 · 「우유 사기 할일에 추가」 · 「리마인드 …」 처럼 보내도 여기에 들어옵니다(
        <Link href="/admin/memos" className="underline underline-offset-4">
          메모
        </Link>
        에서 연결). 「할일 10/15 보고서 내기」 · 「내일 우유 사기」 · 「10/12~10/15 출장」 처럼
        날짜를 쓰면 그 날이 기간에 들어갑니다. 「오후 7시 운동」 · 「7시~9시 회의」 처럼 시각을 쓰면 시각도 들어가고, 날이 없으면
        오늘입니다. 「내일 우유 사기」 처럼 할 일로 보이면 「할일」 을 빼도 받습니다. 여기와 떠 있는 「+」
        창에서 적을 때도 날짜 · 시각 칸을 비워 두면 글에서 읽습니다(Gemini 키가 있으면 AI 가).
      </p>

      <form
        action={addTodoAction}
        aria-label="할 일 더하기"
        className="mt-6 flex flex-wrap items-center gap-2"
      >
        <input
          name="title"
          required
          aria-label="새 할 일"
          placeholder="할 일 (「내일 오후 7시 운동」 처럼 쓰면 날짜 · 시각을 읽습니다)"
          className={`${field} min-w-0 flex-1`}
        />
        <RangeInputs />
        <SubmitButton className={primary}>
          더하기
        </SubmitButton>
      </form>

      {open.length === 0 ? (
        <p className="mt-10 text-sm text-muted">남은 할 일이 없습니다. 🎉</p>
      ) : (
        <ul className="mt-8 divide-y divide-border" aria-label="남은 할 일">
          {open.map((todo) => {
            const label = rangeLabel(todo);
            const [prefix, tone] = STATE_STYLE[rangeState(todo, today, now)];
            return (
              <li key={todo.id} className="flex flex-wrap items-center gap-3 py-3">
                <form action={toggleTodoAction}>
                  <input type="hidden" name="id" value={todo.id} />
                  <input type="hidden" name="done" value="1" />
                  <button
                    type="submit"
                    aria-label={`${todo.title ?? "할 일"} 끝냄`}
                    className="grid size-5 place-items-center rounded border border-foreground/40 transition-colors hover:bg-foreground/10"
                  />
                </form>
                <span className="min-w-0 flex-1 text-sm">{todo.title ?? "열 수 없음"}</span>
                {todo.source === "telegram" ? (
                  <span className="text-xs text-sky-700 dark:text-sky-400">텔레그램</span>
                ) : null}
                {label ? (
                  <span className={`text-xs tabular-nums ${tone}`}>
                    {prefix}
                    {label}
                  </span>
                ) : null}
                {todo.title !== null ? (
                  <details className="basis-full sm:basis-auto">
                    <summary className={`${button} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
                      고치기
                    </summary>
                    <form action={saveTodoAction} className="mt-2 flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={todo.id} />
                      <input
                        name="title"
                        required
                        defaultValue={todo.title}
                        aria-label="할 일 고치기"
                        className={`${field} min-w-0 flex-1`}
                      />
                      <RangeInputs
                        startOn={todo.startOn}
                        dueOn={todo.dueOn}
                        startTime={todo.startTime}
                        endTime={todo.endTime}
                        edit
                      />
                      <SubmitButton className={primary}>
                        저장
                      </SubmitButton>
                    </form>
                  </details>
                ) : null}
                <form action={deleteTodoAction}>
                  <input type="hidden" name="id" value={todo.id} />
                  <DeleteButton
                    aria-label="할 일 삭제"
                    className={`${button} text-red-600 dark:text-red-400`}
                    confirmMessage="지울까요?"
                  />
                </form>
              </li>
            );
          })}
        </ul>
      )}

      {done.length > 0 ? (
        <details className="mt-10">
          <summary className="cursor-pointer text-sm text-muted">
            끝낸 일 {done.length}
          </summary>
          <ul className="mt-3 divide-y divide-border" aria-label="끝낸 일">
            {done.map((todo) => (
              <li key={todo.id} className="flex items-center gap-3 py-2.5">
                <form action={toggleTodoAction}>
                  <input type="hidden" name="id" value={todo.id} />
                  <input type="hidden" name="done" value="0" />
                  <SubmitButton
                    aria-label={`${todo.title ?? "할 일"} 되살리기`}
                    className="grid size-5 place-items-center rounded border border-foreground/40 bg-foreground/80 text-xs text-background"
                  >
                    ✓
                  </SubmitButton>
                </form>
                <span className="flex-1 text-sm text-muted line-through">
                  {todo.title ?? "열 수 없음"}
                </span>
              </li>
            ))}
          </ul>
          <form action={clearDoneAction} className="mt-3">
            <DeleteButton
              aria-label="끝낸 일 모두 지우기"
              className={`${button} text-red-600 dark:text-red-400`}
              confirmMessage="끝낸 일을 모두 지울까요?"
            >
              끝낸 일 지우기
            </DeleteButton>
          </form>
        </details>
      ) : null}
    </Container>
  );
}
