"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  polishMeetingAction,
  refineMeetingAction,
  removeMeetingRequestAction,
} from "@/app/admin/ai/meetings/actions";

type Target = "transcript" | "summary" | "minutes";

const NAME: Record<Target, string> = { transcript: "대본", summary: "요약", minutes: "회의록" };

const HINT: Record<Target, string> = {
  transcript: "비워 두면 잘못 알아들은 말을 바로잡습니다. 예: 「김 부장」 은 「김철수 부장」 으로 적어 줘.",
  summary: "예: 결정한 것에 예산 금액을 꼭 넣어 줘. 할 일은 담당자별로 묶어 줘.",
  minutes: "예: 참석자는 김철수 · 이영희 · 박민수야. 논의 내용을 더 자세히 써 줘.",
};

const button =
  "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5 disabled:opacity-50";

/**
 * AI에게 고쳐 달라기(MYH-293 · MYH-294). 대본 · 요약 · 회의록을 AI 가 고친다. 적은 지시는
 * 회의에 기억해 두어 AI 가 다시 만들 때도 지킨다 - 기억한 지시는 이 창 안에 보이고 지울 수 있다.
 * 대본은 지시를 비워도 된다: 잘못 알아들은 말만 바로잡는다(예전 「AI로 다듬기」).
 * AI 는 뒤에서 고친다 - 맡기면 창을 닫고, 회의 화면의 상태 배지가 알린다.
 *
 * 부모의 버튼 줄(flex-wrap) 안에 놓인다. 버튼은 그 줄에, 펼친 창 · 오류는 basis-full
 * order-last 로 줄 아래에 따로 선다
 */
export default function MeetingRefine({
  meetingId,
  target,
  requests,
  disabled = false,
}: {
  meetingId: number;
  target: Target;
  requests: { id: number; prompt: string }[];
  /** 대본을 정리하는 중 등 - 받지 않는다 */
  disabled?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const name = NAME[target];
  const empty = !text.trim();
  // 대본만 지시 없이 보낼 수 있다
  const canEmpty = target === "transcript";

  const send = () =>
    start(async () => {
      setError(null);
      let r: { ok?: true; error?: string };
      try {
        if (empty) {
          r = await polishMeetingAction(meetingId);
        } else {
          const form = new FormData();
          form.set("id", String(meetingId));
          form.set("target", target);
          form.set("request", text);
          r = await refineMeetingAction(form);
        }
      } catch {
        r = { error: "보내지 못했습니다." };
      }
      setError(r.error ?? null);
      if (r.ok) {
        setText("");
        setOpen(false);
      }
      // 실패해도 지시는 기억해 두었을 수 있다 - 새로 읽는다
      router.refresh();
    });

  const below = "basis-full order-last";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-expanded={open}
        className={`${button} ${open ? "bg-foreground/[0.06]" : ""}`}
      >
        AI에게 고쳐 달라기
        {requests.length > 0 ? <span className="ml-1.5 text-xs text-muted">· 기억한 지시 {requests.length}</span> : null}
      </button>
      {open ? (
        <div className={`${below} mt-1 rounded-lg border border-border p-3`}>
          <label htmlFor={`refine-${target}`} className="text-sm font-medium">
            {name}을 어떻게 고칠까요?
          </label>
          <textarea
            id={`refine-${target}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={1000}
            disabled={pending}
            placeholder={HINT[target]}
            className="mt-2 w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={send}
              disabled={pending || (empty && !canEmpty)}
              className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "맡기는 중…" : empty && canEmpty ? "잘못 들은 말 바로잡기" : "고쳐 달라기"}
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={pending} className={`${button} text-muted`}>
              닫기
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            적은 지시는 이 회의에 기억해 두고, AI가 {name}을 다시 만들 때도 지킵니다.
          </p>
          {requests.length > 0 ? (
            <ol aria-label={`${name}에 기억한 지시`} className="mt-2 space-y-1.5 text-sm">
              {requests.map((r) => (
                <li key={r.id} className="flex items-start gap-2 rounded-md bg-foreground/[0.04] px-2 py-1">
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{r.prompt}</span>
                  <form action={removeMeetingRequestAction}>
                    <input type="hidden" name="id" value={meetingId} />
                    <input type="hidden" name="requestId" value={r.id} />
                    <button
                      type="submit"
                      aria-label="이 지시 지우기"
                      className="rounded px-1 text-xs text-muted transition-colors hover:text-foreground"
                    >
                      ✕
                    </button>
                  </form>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className={`${below} text-sm text-red-600 dark:text-red-400`}>
          {error}
        </p>
      ) : null}
    </>
  );
}
