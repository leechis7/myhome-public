"use client";

import { useState, useTransition } from "react";
import { decideConsent } from "@/app/oauth/consent/actions";

const primary =
  "rounded-lg bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50";
const plain =
  "rounded-lg border border-border px-5 py-2.5 text-sm transition-colors hover:bg-foreground/5 disabled:opacity-50";

/** 동의 화면의 「허락」 · 「거절」(MYH-301). 누르면 서버가 정한 주소로 넘어간다 */
export default function ConsentButtons({ query }: { query: string }) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const [leaving, setLeaving] = useState(false);

  function decide(allow: boolean) {
    setError(undefined);
    startTransition(async () => {
      const result = await decideConsent(query, allow);
      if (result.url) {
        setLeaving(true);
        window.location.assign(result.url);
      } else {
        setError(result.error ?? "처리하지 못했습니다.");
      }
    });
  }

  const busy = pending || leaving;
  return (
    <div className="mt-8">
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => decide(true)} disabled={busy} className={primary}>
          {busy ? "처리 중…" : "허락"}
        </button>
        <button type="button" onClick={() => decide(false)} disabled={busy} className={plain}>
          거절
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
