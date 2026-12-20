import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Container from "@/components/Container";
import AssistantReply from "@/components/admin/AssistantReply";
import DeleteButton from "@/components/admin/DeleteButton";
import MeetingNotes from "@/components/admin/MeetingNotes";
import MeetingRefine from "@/components/admin/MeetingRefine";
import MeetingSummaryButton from "@/components/admin/MeetingSummaryButton";
import RefreshWhile from "@/components/admin/RefreshWhile";
import TranscriptEditor from "@/components/admin/TranscriptEditor";
import {
  clearJobErrorAction,
  closeMeetingAction,
  deleteMeetingAction,
  deleteMeetingAudioAction,
  renameMeetingAction,
  reopenMeetingAction,
} from "@/app/admin/ai/meetings/actions";
import { formatDateTime } from "@/lib/format";
import { audioMinutes, meetingAudioSize } from "@/lib/my-space/meeting-audio";
import { activeJob, JOB_LABEL, stalledJob } from "@/lib/my-space/meeting-job";
import { getMeeting, listMeetingRequests, listTranscripts, type TranscriptKind } from "@/lib/my-space/meetings";
import { isAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import SubmitButton from "@/components/SubmitButton";

export const metadata: Metadata = {
  title: "회의",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const button =
  "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5";

/** 칸 아래 버튼 줄(MYH-294) */
const tools = "mt-3 flex flex-wrap items-center gap-2";

/**
 * 녹음 시작부터 몇 분 몇 초. 조각 길이가 기기마다 달라(30초 · 10초) 받아쓴 때로 센다 -
 * 받아쓰는 데 걸린 몇 초만큼 늦게 찍힌다
 */
function offset(at: Date, started: Date) {
  const s = Math.max(0, Math.floor((at.getTime() - started.getTime()) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** 단계를 남긴 때 「14:32」 - 탭 순서는 늘 같아서 실제로 거친 차례를 이것으로 본다(MYH-287) */
const savedFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** 대본 단계의 이름(MYH-287) */
const KIND_LABEL: Record<TranscriptKind, string> = {
  live: "처음",
  relisten: "다시 받아쓴 것",
  polish: "다듬은 것",
  edit: "내가 고친 것",
};

/** 회의 화면의 탭(MYH-294). 회의록이 먼저 - 남에게 돌릴 결과물이다 */
const TABS = [
  { key: "minutes", label: "회의록" },
  { key: "summary", label: "요약" },
  { key: "transcript", label: "대본" },
  { key: "audio", label: "녹음" },
] as const;
type Tab = (typeof TABS)[number]["key"];

/** 회의 길이 「42분」 */
function lengthOf(start: Date, end: Date) {
  const min = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
  return min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`;
}

/** ⋯ 메뉴의 한 줄 */
const menuItem = "block w-full rounded-md px-3 py-1.5 text-left text-sm transition-colors hover:bg-foreground/5";

/**
 * 회의 하나(MYH-265 · MYH-294). 머리에 제목 · 때 · 상태(한 곳에서만 알린다) · 마감 · ⋯ 메뉴,
 * 아래는 회의록 · 요약 · 대본 · 녹음 탭. 탭마다 버튼 줄은 같다: AI에게 고쳐 달라기 →
 * 다시 만들기(대본은 직접 고치기). 자주 안 쓰는 일(제목 다시 만들기 · 오픈클로 · 녹음으로
 * 다시 받아쓰기 · 회의 삭제)은 ⋯ 메뉴에 모은다
 */
export default async function MeetingPage({ params, searchParams }: PageProps<"/admin/ai/meetings/[id]">) {
  if (!(await isAdmin())) redirect("/admin");
  if (!hasSecretKey()) notFound();
  const id = Number((await params).id);
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) notFound();
  const q = await searchParams;
  // 대본의 이전 버전(처음 · 다시 받아쓴 것 · 다듬은 것 · 고친 것, MYH-287). ?v= 로 고른다
  const transcripts = await listTranscripts(meeting.id);
  // AI 에게 준 지시(MYH-293). 대본 · 요약 · 회의록마다 기억해 두고 다시 만들 때 읽는다
  const requests = await listMeetingRequests(meeting.id);
  const asked = (target: "transcript" | "summary" | "minutes") =>
    requests.filter((r) => r.target === target).map((r) => ({ id: r.id, prompt: r.prompt }));
  const picked = transcripts.find((t) => t.kind === q.v) ?? null;
  const shownLines = picked ? picked.lines : meeting.chunks;
  // 뒤에서 하는 AI 일(MYH-294). 하는 동안은 고치는 버튼을 숨기고 상태만 알린다
  const job = activeJob(meeting);
  const stalled = stalledJob(meeting);
  // 남겨 둔 녹음 파일(MYH-287). 녹음 중 · 받아쓰는 중에는 지우지 못하게 숨긴다
  const audioBytes =
    meeting.endedAt && job !== "relisten" && job !== "file" ? await meetingAudioSize(meeting.id) : 0;

  const ended = meeting.endedAt !== null;
  const hasText = meeting.chunks.length > 0;
  // 마감한 회의(MYH-294) - 고치는 버튼을 모두 숨긴다
  const closed = meeting.closedAt !== null;
  // 회의록을 쓰고 있는가 - 빈 회의록 칸에 기다리라고 보인다
  const writingMinutes = job === "wrapup" || job === "file" || job === "relisten" || job === "minutes";
  // 고칠 수 있는 때: 끝났고, 대본이 있고, AI 가 다른 일을 하지 않고, 마감 전
  const editable = ended && hasText && !job && !closed;

  // 상태는 머리의 한 곳에서만 알린다(MYH-294)
  const status = job
    ? { text: JOB_LABEL[job].long, busy: true }
    : !ended
      ? { text: "녹음이 끝나지 않았습니다", busy: false }
      : closed
        ? { text: `✓ ${formatDateTime(meeting.closedAt!)}에 마감`, busy: false }
        : null;
  // 지난 AI 일이 실패했거나 중간에 멈췄으면 알린다(✕ 로 지운다)
  const failure =
    meeting.jobError ??
    (stalled ? `「${JOB_LABEL[stalled].short.replace(/ 중$/, "")}」 이 중간에 멈췄습니다. 다시 해 주세요.` : null);

  const tabs = TABS.filter((t) => t.key !== "audio" || audioBytes > 0);
  const tab: Tab = tabs.find((t) => t.key === q.tab)?.key ?? "minutes";
  const tabHref = (key: Tab) => `/admin/ai/meetings/${meeting.id}${key === "minutes" ? "" : `?tab=${key}`}`;

  return (
    <Container>
      <Link href="/admin/ai/meetings" className="text-sm text-muted hover:text-foreground">
        ← 회의 목록
      </Link>

      {/* 머리: 제목 · 마감 · ⋯ */}
      <div className="mt-3 flex flex-wrap items-start gap-2">
        <h1 className="min-w-0 flex-1 basis-full text-2xl font-semibold tracking-tight break-words sm:basis-0">
          {meeting.title}
        </h1>
        {/* 버튼 묶음은 늘 오른쪽 끝에 - 모바일에서 제목 아래 줄로 내려가도 ⋯ 메뉴가 화면 안에 펼쳐진다 */}
        <div className="ml-auto flex items-start gap-2">
          {editable ? (
            <form action={closeMeetingAction}>
              <input type="hidden" name="id" value={meeting.id} />
              <DeleteButton
                aria-label="회의 마감"
                className="rounded-lg bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
                confirmLabel="예, 마감합니다"
                confirmClassName="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
                confirmMessage={`대본의 이전 버전을 지우고 지금 대본 · 요약 · 회의록만 남긴 채 고치지 못하게 합니다.${audioBytes > 0 ? " 녹음 파일은 남깁니다." : ""}`}
              >
                ✓ 마감
              </DeleteButton>
            </form>
          ) : null}
          <details className="relative">
            <summary
              aria-label="더 보기"
              className="cursor-pointer list-none rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5 [&::-webkit-details-marker]:hidden"
            >
              ⋯
            </summary>
            <div
              role="group"
              aria-label="회의 메뉴"
              className="absolute right-0 z-20 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background p-1.5 shadow-lg"
            >
              {editable ? (
                <form action={renameMeetingAction} className="flex gap-1.5 px-1.5 py-1">
                  <input type="hidden" name="id" value={meeting.id} />
                  <input
                    key={meeting.title}
                    name="title"
                    defaultValue={meeting.title}
                    aria-label="회의 제목"
                    required
                    maxLength={200}
                    className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 py-1 text-sm outline-none focus:border-foreground/40"
                  />
                  <SubmitButton className="rounded-md border border-border px-2 py-1 text-sm">저장</SubmitButton>
                </form>
              ) : null}
              {editable ? <MeetingSummaryButton id={meeting.id} again kind="title" menu /> : null}
              {editable ? <MeetingSummaryButton id={meeting.id} again={meeting.handoff !== null} kind="handoff" menu /> : null}
              {audioBytes > 0 && !job ? (
                <>
                  <MeetingSummaryButton id={meeting.id} again kind="relisten" menu />
                  <p className="px-3 pb-1.5 text-xs text-muted">
                    말이 통째로 빠졌을 때 녹음 전체로 다시 받아씁니다(몇 분).
                    {closed ? " 마감이 풀리고 처음처럼 다시 만듭니다." : ""}
                  </p>
                </>
              ) : null}
              {closed ? (
                <form action={reopenMeetingAction}>
                  <input type="hidden" name="id" value={meeting.id} />
                  <SubmitButton className={menuItem}>마감 풀기</SubmitButton>
                </form>
              ) : null}
              <form action={deleteMeetingAction} className="mt-1 border-t border-border px-1.5 pt-1.5">
                <input type="hidden" name="id" value={meeting.id} />
                <DeleteButton
                  aria-label="회의 삭제"
                  className="rounded-md px-1.5 py-1 text-sm text-red-600 dark:text-red-400"
                  confirmMessage={`「${meeting.title}」 을 지울까요? 대본${audioBytes > 0 ? " · 녹음 파일" : ""}도 함께 지워집니다.`}
                >
                  회의 삭제
                </DeleteButton>
              </form>
            </div>
          </details>
        </div>
      </div>

      {/* 때 · 길이 · 상태 */}
      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted tabular-nums">
        <span>
          {formatDateTime(meeting.startedAt)}
          {meeting.source === "file" ? " · 녹음 파일" : ended ? ` · ${lengthOf(meeting.startedAt, meeting.endedAt!)}` : ""}
        </span>
        {status ? (
          <span
            role="status"
            className={`rounded-full px-2 py-0.5 text-xs ${
              status.busy ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-foreground/[0.06] text-foreground/80"
            }`}
          >
            {status.busy ? "● " : ""}
            {status.text}
          </span>
        ) : null}
      </p>
      {status?.busy ? <RefreshWhile /> : null}
      {failure ? (
        <form
          action={clearJobErrorAction}
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm text-red-700 dark:text-red-300"
        >
          <input type="hidden" name="id" value={meeting.id} />
          <span className="min-w-0 flex-1">{failure}</span>
          <button type="submit" aria-label="알림 지우기" className="rounded px-1 text-xs opacity-70 hover:opacity-100">
            ✕
          </button>
        </form>
      ) : null}

      {/* 참석자 · 용어집(MYH-294) */}
      <MeetingNotes
        meetingId={meeting.id}
        participants={meeting.participants}
        glossary={meeting.glossary}
        editable={!closed}
      />

      {/* 탭 */}
      <nav aria-label="회의 내용" className="mt-6 flex flex-wrap gap-1 border-b border-border pb-2 text-sm">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={tabHref(t.key)}
            scroll={false}
            aria-current={tab === t.key ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              tab === t.key ? "bg-foreground/[0.08] font-medium" : "text-muted hover:text-foreground"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "minutes" ? (
        <section aria-label="회의록" className="mt-4 text-sm">
          {meeting.minutes ? (
            <AssistantReply content={meeting.minutes} />
          ) : (
            <p className="text-muted">{writingMinutes ? "회의록을 쓰고 있습니다. 끝나면 저절로 보입니다." : "아직 회의록이 없습니다."}</p>
          )}
          {editable ? (
            <div className={tools}>
              {meeting.minutes ? <MeetingRefine meetingId={meeting.id} target="minutes" requests={asked("minutes")} /> : null}
              <MeetingSummaryButton id={meeting.id} again={meeting.minutes !== null} kind="minutes" />
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "summary" ? (
        <section aria-label="요약" className="mt-4 text-sm">
          {meeting.summary ? <AssistantReply content={meeting.summary} /> : <p className="text-muted">아직 요약이 없습니다.</p>}
          {editable ? (
            <div className={tools}>
              {meeting.summary ? <MeetingRefine meetingId={meeting.id} target="summary" requests={asked("summary")} /> : null}
              <MeetingSummaryButton id={meeting.id} again={meeting.summary !== null} />
            </div>
          ) : null}
          {/* 오픈클로에 맡긴 결과(MYH-268). 맡기기는 ⋯ 메뉴에 */}
          {meeting.handoff ? (
            <div className="mt-6 rounded-xl border border-border p-4">
              <h2 className="mb-2 text-sm font-semibold">오픈클로가 한 일</h2>
              <AssistantReply content={meeting.handoff} />
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "transcript" ? (
        <section aria-label="대본" className="mt-4">
          {/* 이전 버전(MYH-287) - 늘 보일 것은 아니라 접어 둔다 */}
          {transcripts.length > 0 ? (
            <details open={picked !== null} className="text-sm">
              <summary className="cursor-pointer text-muted">이전 버전 {transcripts.length}개</summary>
              <nav aria-label="대본 버전" className="mt-2 flex flex-wrap gap-1">
                {[
                  { kind: null, label: "지금 대본" },
                  ...transcripts.map((t) => ({ kind: t.kind, label: `${KIND_LABEL[t.kind]} · ${savedFmt.format(t.savedAt)}` })),
                ].map((t) => {
                  const on = (picked?.kind ?? null) === t.kind;
                  return (
                    <Link
                      key={t.kind ?? "now"}
                      href={`/admin/ai/meetings/${meeting.id}?tab=transcript${t.kind ? `&v=${t.kind}` : ""}`}
                      aria-current={on ? "page" : undefined}
                      scroll={false}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        on ? "bg-foreground/[0.08] font-medium" : "text-muted hover:text-foreground"
                      }`}
                    >
                      {t.label}
                    </Link>
                  );
                })}
              </nav>
              {picked ? (
                <p className="mt-1 text-xs text-muted">
                  「{KIND_LABEL[picked.kind]}」 버전입니다({formatDateTime(picked.savedAt)}). 요약 · 회의록은 지금 대본으로 씁니다.
                </p>
              ) : null}
            </details>
          ) : null}
          {shownLines.length === 0 ? (
            <p className="mt-3 text-sm text-muted">받아쓴 말이 없습니다.</p>
          ) : (
            <TranscriptEditor
              // 버전을 바꾸면 고치던 것을 버리고 새로 그린다
              key={picked?.kind ?? "now"}
              meetingId={meeting.id}
              lines={shownLines.map((c, i) => ({
                // 이전 버전은 고치지 않으니 차례만. 지금 대본은 조각 번호
                seq: picked ? i : (meeting.chunks[i]?.seq ?? i),
                text: c.text,
                // 올린 파일은 조각이 30초가 아니라 문단이다 - 시각을 적지 않는다
                at: meeting.source === "file" ? null : offset(c.at, meeting.startedAt),
              }))}
              editable={!picked && editable}
              tools={
                !picked && editable ? (
                  <MeetingRefine meetingId={meeting.id} target="transcript" requests={asked("transcript")} />
                ) : null
              }
            />
          )}
        </section>
      ) : null}

      {tab === "audio" && audioBytes > 0 ? (
        <section aria-label="녹음 파일" className="mt-4 text-sm">
          {/* 녹음 듣기(MYH-287). 녹음이 끊긴 동안은 소리가 없어 이어 붙는다 - 대본의 몇 분째와 어긋날 수 있다 */}
          <audio
            controls
            preload="metadata"
            src={`/admin/ai/meetings/${meeting.id}/audio`}
            aria-label="회의 녹음"
            className="w-full"
          />
          <p className="mt-2 text-xs text-muted">
            {audioMinutes(audioBytes)}분 · {(audioBytes / 1024 / 1024).toFixed(0)}MB, 서버에 암호화해 두었습니다. 지워도
            대본 · 요약 · 회의록은 남습니다. 말이 통째로 빠졌으면 ⋯ 메뉴의 「녹음으로 다시 받아쓰기」.
          </p>
          <form action={deleteMeetingAudioAction} className="mt-3">
            <input type="hidden" name="id" value={meeting.id} />
            <DeleteButton
              aria-label="녹음 파일 지우기"
              className={`${button} text-red-600 dark:text-red-400`}
              confirmMessage="녹음 파일을 지울까요? 되돌릴 수 없습니다."
            >
              녹음 파일 지우기
            </DeleteButton>
          </form>
        </section>
      ) : null}
    </Container>
  );
}
