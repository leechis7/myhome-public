"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveMeetingNotesAction } from "@/app/admin/ai/meetings/actions";

const field =
  "mt-1 w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-foreground/40";

/** 접힌 줄에 보일 말 「참석자 김철수, 이영희 · 용어 5개」 */
function brief(participants: string, glossary: string) {
  const who = participants.split(/[\n,，、]/).map((w) => w.trim()).filter(Boolean);
  const words = glossary.split(/[\n,，、]/).map((w) => w.trim()).filter(Boolean);
  const parts = [
    who.length ? `참석자 ${who.slice(0, 4).join(", ")}${who.length > 4 ? ` 외 ${who.length - 4}명` : ""}` : "",
    words.length ? `용어 ${words.length}개` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

/**
 * 회의의 참석자 · 용어집(MYH-294). 적어 두면 받아쓰기 · 대본 다듬기 · 요약 · 회의록이 이름 ·
 * 용어를 바르게 적는다. 이미 쓴 요약 · 회의록은 「다시 만들기」 를 눌러야 바뀐다.
 * 마감한 회의는 읽기만 한다
 */
export default function MeetingNotes({
  meetingId,
  participants,
  glossary,
  editable,
}: {
  meetingId: number;
  participants: string;
  glossary: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const summary = brief(participants, glossary);
  if (!editable && !summary) return null;

  const save = (form: FormData) =>
    start(async () => {
      setError(null);
      setSaved(false);
      const r = await saveMeetingNotesAction(form).catch(() => ({ error: "저장하지 못했습니다." }) as const);
      if ("error" in r && r.error) setError(r.error);
      else {
        setSaved(true);
        router.refresh();
      }
    });

  return (
    <details className="mt-3 rounded-lg border border-border text-sm">
      <summary className="cursor-pointer px-3 py-2">
        <span className="font-medium">참석자 · 용어집</span>
        <span className="ml-2 text-muted">
          {summary || "적어 두면 이름 · 용어를 바르게 받아쓰고 회의록에 씁니다"}
        </span>
      </summary>
      {editable ? (
        <form action={save} className="border-t border-border px-3 py-3">
          <input type="hidden" name="id" value={meetingId} />
          <label className="block">
            <span className="text-xs text-muted">참석자(쉼표나 줄로 나눔)</span>
            <textarea
              name="participants"
              defaultValue={participants}
              rows={2}
              maxLength={2000}
              placeholder="예: 김철수 부장, 이영희 과장, 박민수"
              className={field}
            />
          </label>
          <label className="mt-2 block">
            <span className="text-xs text-muted">이 회의의 용어(환경설정의 용어집에 더해 씀)</span>
            <textarea
              name="glossary"
              defaultValue={glossary}
              rows={2}
              maxLength={2000}
              placeholder="예: 레이지오라, 스프린트, KPI"
              className={field}
            />
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "저장하는 중…" : "저장"}
            </button>
            {saved ? (
              <span role="status" className="text-xs text-muted">
                저장했습니다. 이미 쓴 요약 · 회의록은 「다시 만들기」 를 눌러야 바뀝니다.
              </span>
            ) : null}
            {error ? (
              <span role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </span>
            ) : null}
          </div>
        </form>
      ) : (
        <dl className="space-y-1 border-t border-border px-3 py-3">
          {participants ? (
            <div>
              <dt className="inline text-muted">참석자 </dt>
              <dd className="inline whitespace-pre-wrap">{participants}</dd>
            </div>
          ) : null}
          {glossary ? (
            <div>
              <dt className="inline text-muted">용어 </dt>
              <dd className="inline whitespace-pre-wrap">{glossary}</dd>
            </div>
          ) : null}
        </dl>
      )}
    </details>
  );
}
