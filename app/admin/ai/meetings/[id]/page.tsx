import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Container from "@/components/Container";
import AssistantReply from "@/components/admin/AssistantReply";
import DeleteButton from "@/components/admin/DeleteButton";
import MeetingSummaryButton from "@/components/admin/MeetingSummaryButton";
import RefreshWhile from "@/components/admin/RefreshWhile";
import TranscriptEditor from "@/components/admin/TranscriptEditor";
import {
  deleteMeetingAction,
  deleteMeetingAudioAction,
  renameMeetingAction,
} from "@/app/admin/ai/meetings/actions";
import { formatDateTime } from "@/lib/format";
import { meetingAudioSize } from "@/lib/my-space/meeting-audio";
import { getMeeting, listTranscripts, type TranscriptKind } from "@/lib/my-space/meetings";
import { isAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import SubmitButton from "@/components/SubmitButton";

export const metadata: Metadata = {
  title: "회의",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** 회의를 끝내고 이만큼 지나도 회의록이 없으면 못 쓴 것으로 본다 */
const MINUTES_WAIT_MS = 4 * 60 * 1000;

/** 방금 끝난 회의인가. 화면은 요청마다 새로 그린다(force-dynamic) */
function justEnded(endedAt: Date) {
  return Date.now() - endedAt.getTime() < MINUTES_WAIT_MS;
}

const button =
  "rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5";

/**
 * 녹음 시작부터 몇 분 몇 초. 조각 길이가 기기마다 달라(30초 · 10초) 받아쓴 때로 센다 -
 * 받아쓰는 데 걸린 몇 초만큼 늦게 찍힌다
 */
function offset(at: Date, started: Date) {
  const s = Math.max(0, Math.floor((at.getTime() - started.getTime()) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** 16kHz · 16비트 PCM 바이트를 분으로(올림) */
function audioMinutes(bytes: number) {
  return Math.max(1, Math.ceil(bytes / (16_000 * 2 * 60)));
}

/** 회의 하나(MYH-265): 제목 고치기, 대본, 지우기 */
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

export default async function MeetingPage({ params, searchParams }: PageProps<"/admin/ai/meetings/[id]">) {
  if (!(await isAdmin())) redirect("/admin");
  if (!hasSecretKey()) notFound();
  const id = Number((await params).id);
  const meeting = Number.isInteger(id) ? await getMeeting(id) : null;
  if (!meeting) notFound();
  // 대본 단계(처음 · 다시 받아쓴 것 · 다듬은 것, MYH-287). ?v= 로 고른다. 없으면 지금 대본
  const transcripts = await listTranscripts(meeting.id);
  const v = (await searchParams).v;
  const picked = transcripts.find((t) => t.kind === v) ?? null;
  const shownLines = picked ? picked.lines : meeting.chunks;
  // 다시 받아쓰려고 둔 녹음 파일(MYH-287). 녹음 중 · 다시 받아쓰는 중에는 지우지 못하게 숨긴다
  const audioBytes = meeting.endedAt && !meeting.relistening ? await meetingAudioSize(meeting.id) : 0;
  // 회의를 끝내면 회의록을 뒤에서 쓴다(MYH-287). 그동안은 화면을 다시 읽는다
  const writingMinutes =
    meeting.relistening ||
    (!meeting.minutes &&
    meeting.chunks.length > 0 &&
    meeting.endedAt !== null &&
    meeting.source !== "file" &&
    justEnded(meeting.endedAt));

  return (
    <Container>
      <Link href="/admin/ai/meetings" className="text-sm text-muted hover:text-foreground">
        ← 회의 목록
      </Link>
      <form action={renameMeetingAction} className="mt-3 flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={meeting.id} />
        {/* key: AI 가 제목을 새로 지으면 칸도 새 제목으로. 좁은 화면에서는 한 줄을 다 쓰고 단추는 아래로(MYH-279) */}
        <input
          key={meeting.title}
          name="title"
          defaultValue={meeting.title}
          aria-label="회의 제목"
          required
          maxLength={200}
          className="min-w-0 flex-1 basis-full rounded-lg border border-transparent bg-transparent px-1 text-2xl font-semibold tracking-tight outline-none hover:border-border focus:border-foreground/40 sm:basis-0"
        />
        <SubmitButton className={button}>
          제목 저장
        </SubmitButton>
        {meeting.chunks.length > 0 ? <MeetingSummaryButton id={meeting.id} again kind="title" /> : null}
      </form>
      <p className="mt-1 text-sm text-muted tabular-nums">
        {formatDateTime(meeting.startedAt)}
        {meeting.source === "file"
          ? meeting.endedAt
            ? " · 녹음 파일"
            : " · 녹음 파일을 받아쓰는 중입니다(길면 몇 분). 끝나면 저절로 보입니다"
          : meeting.endedAt
            ? ` ~ ${formatDateTime(meeting.endedAt)}`
            : " · 녹음이 끝나지 않았습니다"}
      </p>
      {meeting.source === "file" && !meeting.endedAt ? <RefreshWhile /> : null}
      {/* 대본을 정리하는 중(MYH-287) - 전체 녹음으로 다시 받아쓰기 · 오픈클로 다듬기. 끝나면 대본 · 요약 · 회의록이 바뀐다 */}
      {meeting.relistening ? (
        <p role="status" className="mt-3 rounded-lg bg-foreground/[0.06] px-3 py-2 text-sm">
          대본을 정리하는 중입니다(전체 녹음으로 다시 받아쓰기 · 오픈클로 다듬기, 회의 길이에 따라 몇 분). 끝나면
          대본 · 요약 · 회의록이 저절로 바뀝니다.
        </p>
      ) : null}

      {/* 요약 · 결정 · 할 일(MYH-266). 할 일은 카드 - 누를 때만 넣는다 */}
      <section aria-label="요약" className="mt-6 rounded-xl border border-border p-4 text-sm">
        {meeting.summary ? (
          <AssistantReply content={meeting.summary} />
        ) : (
          <p className="text-muted">아직 요약이 없습니다.</p>
        )}
        {meeting.chunks.length > 0 ? (
          <div className="mt-3">
            <MeetingSummaryButton id={meeting.id} again={meeting.summary !== null} />
          </div>
        ) : null}
      </section>

      {/* 정식 회의록(MYH-287). 남에게 돌릴 수 있는 양식 */}
      <h2 className="mt-8 text-lg font-semibold">회의록</h2>
      <section aria-label="회의록" className="mt-3 rounded-xl border border-border p-4 text-sm">
        {meeting.minutes ? (
          <AssistantReply content={meeting.minutes} />
        ) : writingMinutes ? (
          <p className="text-muted">
            {meeting.relistening ? "다시 받아쓰기가 끝나면 회의록을 씁니다." : "회의록을 쓰는 중입니다(1분 안팎). 끝나면 저절로 보입니다."}
          </p>
        ) : (
          <p className="text-muted">아직 회의록이 없습니다.</p>
        )}
        {writingMinutes ? <RefreshWhile /> : null}
        {meeting.chunks.length > 0 && !writingMinutes ? (
          <div className="mt-3">
            <MeetingSummaryButton id={meeting.id} again={meeting.minutes !== null} kind="minutes" />
          </div>
        ) : null}
      </section>

      {/* 오픈클로에 맡기기(MYH-268) */}
      {meeting.chunks.length > 0 ? (
        <section aria-label="오픈클로" className="mt-4 rounded-xl border border-border p-4 text-sm">
          {meeting.handoff ? (
            <div className="mb-3">
              <AssistantReply content={meeting.handoff} />
            </div>
          ) : (
            <p className="mb-3 text-muted">
              오픈클로가 자기 도구로 회의에서 나온 일을 처리하고 무엇을 했는지 알려 줍니다. 메일처럼 다른 사람에게
              닿는 일은 초안만 씁니다.
            </p>
          )}
          <MeetingSummaryButton id={meeting.id} again={meeting.handoff !== null} kind="handoff" />
        </section>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">대본</h2>
        {/* 잘못 알아들은 말을 오픈클로가 바로잡는다(MYH-287) */}
        {meeting.chunks.length > 0 && meeting.endedAt && !meeting.relistening ? (
          <MeetingSummaryButton id={meeting.id} again kind="polish" />
        ) : null}
      </div>
      {transcripts.length > 0 ? (
        <nav aria-label="대본 단계" className="mt-2 flex flex-wrap gap-1 text-sm">
          {[{ kind: null, label: "지금 대본" }, ...transcripts.map((t) => ({ kind: t.kind, label: `${KIND_LABEL[t.kind]} · ${savedFmt.format(t.savedAt)}` }))].map(
            (t) => {
              const on = (picked?.kind ?? null) === t.kind;
              return (
                <Link
                  key={t.kind ?? "now"}
                  href={t.kind ? `?v=${t.kind}` : `/admin/ai/meetings/${meeting.id}`}
                  aria-current={on ? "page" : undefined}
                  scroll={false}
                  className={`rounded-md px-2.5 py-1 transition-colors ${
                    on ? "bg-foreground/[0.08] font-medium" : "text-muted hover:text-foreground"
                  }`}
                >
                  {t.label}
                </Link>
              );
            },
          )}
        </nav>
      ) : null}
      {picked ? (
        <p className="mt-1 text-xs text-muted">
          「{KIND_LABEL[picked.kind]}」 대본입니다({formatDateTime(picked.savedAt)}에 남김). 요약 · 회의록은 지금 대본으로 씁니다.
        </p>
      ) : null}
      {shownLines.length === 0 ? (
        <p className="mt-3 text-sm text-muted">받아쓴 말이 없습니다.</p>
      ) : (
        <TranscriptEditor
          // 단계를 바꾸면 고치던 것을 버리고 새로 그린다
          key={picked?.kind ?? "now"}
          meetingId={meeting.id}
          lines={shownLines.map((c, i) => ({
            // 남긴 단계는 고치지 않으니 차례만. 지금 대본은 조각 번호
            seq: picked ? i : (meeting.chunks[i]?.seq ?? i),
            text: c.text,
            // 올린 파일은 조각이 30초가 아니라 문단이다 - 시각을 적지 않는다
            at: meeting.source === "file" ? null : offset(c.at, meeting.startedAt),
          }))}
          editable={!picked && meeting.endedAt !== null && !meeting.relistening}
        />
      )}

      {audioBytes > 0 ? (
        <section aria-label="녹음 파일" className="mt-8 rounded-xl border border-border p-4 text-sm">
          <p>
            녹음 파일 {audioMinutes(audioBytes)}분 ({(audioBytes / 1024 / 1024).toFixed(0)}MB) 을 서버에 암호화해 두었습니다.
            받아쓴 글 · 요약 · 회의록은 지워도 남습니다.
          </p>
          {/* 녹음 듣기(MYH-287). 녹음이 끊긴 동안은 소리가 없어 이어 붙는다 - 대본의 몇 분째와 어긋날 수 있다 */}
          <audio
            controls
            preload="metadata"
            src={`/admin/ai/meetings/${meeting.id}/audio`}
            aria-label="회의 녹음"
            className="mt-3 w-full"
          />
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

      <form action={deleteMeetingAction} className="mt-12 border-t border-border pt-6">
        <input type="hidden" name="id" value={meeting.id} />
        <DeleteButton
          aria-label="회의 삭제"
          className={`${button} text-red-600 dark:text-red-400`}
          confirmMessage={`「${meeting.title}」 을 지울까요? 대본${audioBytes > 0 ? " · 녹음 파일" : ""}도 함께 지워집니다.`}
        />
      </form>
    </Container>
  );
}
