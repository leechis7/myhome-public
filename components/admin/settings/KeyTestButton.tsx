"use client";

import { useState, useTransition } from "react";
import { testAiKeyAction, type KeyTest } from "@/app/admin/settings/actions";

/**
 * 키 연결 확인(MYH-289). 저장된 키로 모델 목록만 받아 본다 - 돈이 들지 않는다.
 * 새로 넣은 키는 먼저 저장해야 확인된다
 */
export default function KeyTestButton({ engine, label }: { engine: string; label: string }) {
  const [result, setResult] = useState<KeyTest | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setResult(await testAiKeyAction(engine)))}
        className="rounded-md border border-border px-2 py-1 transition-colors hover:bg-foreground/5 disabled:opacity-50"
      >
        {pending ? "확인하는 중…" : `${label} 연결 확인`}
      </button>
      {result ? (
        <span
          role="status"
          className={result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}
        >
          {result.ok ? "✓ " : "✗ "}
          {result.message}
        </span>
      ) : (
        <span className="text-muted">저장된 키로 모델 목록만 받아 봅니다(비용 없음).</span>
      )}
    </div>
  );
}
