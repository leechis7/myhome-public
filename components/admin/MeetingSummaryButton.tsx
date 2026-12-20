"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  handOffMeetingAction,
  polishMeetingAction,
  relistenMeetingAction,
  retitleMeetingAction,
  summarizeMeetingAction,
  writeMinutesAction,
} from "@/app/admin/ai/meetings/actions";

const ACTIONS = {
  summary: summarizeMeetingAction,
  handoff: handOffMeetingAction,
  title: retitleMeetingAction,
  minutes: writeMinutesAction,
  polish: polishMeetingAction,
  relisten: relistenMeetingAction,
};

/** 버튼 이름(MYH-294). 칸 제목(요약 · 회의록 · 대본)이 무엇인지 말해 주니 이름에 되풀이하지 않고, 이모지는 쓰지 않는다 */
const LABEL: Record<keyof typeof ACTIONS, (again: boolean) => string> = {
  summary: (again) => (again ? "다시 만들기" : "만들기"),
  minutes: (again) => (again ? "다시 만들기" : "만들기"),
  polish: () => "AI로 다듬기",
  relisten: () => "녹음으로 다시 받아쓰기",
  title: () => "제목 다시 만들기",
  handoff: (again) => (again ? "오픈클로에 다시 맡기기" : "오픈클로에 맡기기"),
};

/**
 * 회의 화면의 단추: 요약 (다시) 만들기(MYH-266) · 오픈클로에 맡기기(MYH-268) ·
 * 제목 다시 만들기(MYH-278) · 회의록 (다시) 만들기 · AI 로 대본 다듬기(MYH-287) ·
 * 녹음으로 다시 받아쓰기(MYH-294).
 * 몇십 초 ~ 몇 분 걸리는 일이라 맡기기만 하고 돌아온다 - 뒤에서 하고, 회의 화면의 상태 배지가
 * 알린다(MYH-294)
 */
export default function MeetingSummaryButton({
  id,
  again,
  kind = "summary",
  menu = false,
}: {
  id: number;
  again: boolean;
  kind?: keyof typeof ACTIONS;
  /** ⋯ 메뉴의 한 줄로(MYH-294) - 테두리 없이 줄을 다 채운다 */
  menu?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className={menu ? "block" : "inline-flex flex-wrap items-center gap-2"}>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await ACTIONS[kind](id);
            setError(r.error ?? null);
            if (r.ok) router.refresh();
          })
        }
        className={
          menu
            ? "block w-full rounded-md px-3 py-1.5 text-left text-sm transition-colors hover:bg-foreground/5 disabled:opacity-50"
            : "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5 disabled:opacity-50"
        }
      >
        {pending ? "맡기는 중…" : LABEL[kind](again)}
      </button>
      {error ? (
        <span role="alert" className={`text-sm text-red-600 dark:text-red-400 ${menu ? "block px-3 pb-1.5" : ""}`}>
          {error}
        </span>
      ) : null}
    </span>
  );
}
