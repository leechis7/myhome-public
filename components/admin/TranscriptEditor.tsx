"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import { saveTranscriptEditAction } from "@/app/admin/ai/meetings/actions";

type Line = { seq: number; text: string; at: string | null };

const button =
  "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5 disabled:opacity-50";

/**
 * 회의 대본(MYH-265). 길어도 화면이 끝없이 내려가지 않게 상자 안에서 내린다.
 * 「직접 고치기」 를 누르면 줄마다 고칠 수 있다(MYH-287) - 몇 분째는 그대로, 비운 줄은 지운다
 */
export default function TranscriptEditor({
  meetingId,
  lines,
  editable,
  tools,
}: {
  meetingId: number;
  lines: Line[];
  /** 지금 대본을 보고 있고, 끝난 회의일 때만 */
  editable: boolean;
  /** 대본 탭의 다른 버튼(AI에게 고쳐 달라기) - 「직접 고치기」 와 한 줄에(MYH-294) */
  tools?: ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const box =
    "mt-3 max-h-[60vh] space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-border p-4 text-sm outline-none focus-visible:border-foreground/40";

  if (!editing) {
    return (
      <>
        <ol aria-label="대본" tabIndex={0} className={box}>
          {lines.map((c, i) => (
            <li key={i} className="flex gap-3">
              {c.at === null ? null : <span className="w-12 shrink-0 text-xs text-muted tabular-nums">{c.at}</span>}
              <span className="whitespace-pre-wrap">{c.text}</span>
            </li>
          ))}
        </ol>
        {editable || tools ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {tools}
            {editable ? (
              <button type="button" className={button} onClick={() => (setEditing(true), setSaved(false))}>
                직접 고치기
              </button>
            ) : null}
            {saved ? (
              <span role="status" className="text-xs text-muted">
                고쳤습니다. 요약 · 회의록은 「다시 만들기」 를 누르면 고친 대본으로 씁니다.
              </span>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <form
      aria-label="대본 고치기"
      action={(formData) =>
        start(async () => {
          const r = await saveTranscriptEditAction(formData);
          setError(r.error ?? null);
          if (r.ok) {
            setEditing(false);
            setSaved(true);
            router.refresh();
          }
        })
      }
    >
      <input type="hidden" name="id" value={meetingId} />
      <ol aria-label="대본" className={box}>
        {lines.map((c) => (
          <li key={c.seq} className="flex gap-3">
            {c.at === null ? null : <span className="w-12 shrink-0 pt-1.5 text-xs text-muted tabular-nums">{c.at}</span>}
            <textarea
              name={`line-${c.seq}`}
              defaultValue={c.text}
              aria-label={`${c.at ?? `${c.seq + 1}번째`} 줄`}
              rows={Math.min(8, Math.max(2, Math.ceil(c.text.length / 60)))}
              className="w-full rounded-lg border border-border bg-transparent px-2 py-1 outline-none focus:border-foreground/40"
            />
          </li>
        ))}
      </ol>
      <p className="mt-1 text-xs text-muted">줄을 비우면 그 줄을 지웁니다. 고치기 전 대본은 「처음」 탭에 남습니다.</p>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background disabled:opacity-50"
        >
          {pending ? "저장 중…" : "대본 저장"}
        </button>
        <button type="button" className={button} disabled={pending} onClick={() => setEditing(false)}>
          그만두기
        </button>
      </div>
    </form>
  );
}
