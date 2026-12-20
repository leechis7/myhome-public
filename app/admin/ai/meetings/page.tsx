import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import Container from "@/components/Container";
import MeetingRecorder from "@/components/admin/MeetingRecorder";
import RecordingUpload from "@/components/admin/RecordingUpload";
import { formatDateTime } from "@/lib/format";
import RefreshWhile from "@/components/admin/RefreshWhile";
import { audioLabel, meetingAudioSize } from "@/lib/my-space/meeting-audio";
import { activeJob, JOB_LABEL, stalledJob, summaryPreview } from "@/lib/my-space/meeting-job";
import { listMeetings } from "@/lib/my-space/meetings";
import { isAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";
import { meetingAiOn, meetingKeepAudioOn, siteListen } from "@/lib/site/settings";

export const metadata: Metadata = {
  title: "회의",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** 회의 길이 「42분」. 끝나지 않았으면 빈 글자 - 상태 배지가 알린다 */
function length(start: Date, end: Date | null, source: string) {
  if (source === "file") return "녹음 파일";
  if (!end) return "";
  const min = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
  return min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`;
}

/** 상태 배지의 색 */
const CHIP = {
  busy: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  failed: "bg-red-500/10 text-red-700 dark:text-red-300",
  plain: "bg-foreground/[0.06] text-foreground/80",
} as const;

/**
 * 회의(MYH-265, 회의 비서 MYH-264 의 1단계). 녹음하며 30초씩 받아쓰고, 지난 회의를
 * 글로 늘어놓는다. 줄마다 제목 · 때 · 길이 · 상태 배지 · 요약 미리보기(MYH-294).
 * 녹음 파일 지우기 같은 일은 회의 화면에서 한다
 */
export default async function MeetingsPage() {
  if (!(await isAdmin())) redirect("/admin");
  if (!hasSecretKey()) notFound();

  const [list, on, listen, keepAudio] = await Promise.all([
    listMeetings(),
    meetingAiOn(),
    siteListen(),
    meetingKeepAudioOn(),
  ]);
  // 남긴 녹음 파일 크기(MYH-294). 녹음 중인 회의는 아직 0 으로 친다
  const audio = await Promise.all(list.map((m) => (m.endedAt ? meetingAudioSize(m.id).catch(() => 0) : 0)));
  // 줄마다 상태 하나(MYH-294): AI 일 중 → 실패 → 녹음 중 → 마감
  const chips = list.map((m) => {
    const job = activeJob(m);
    if (job) return { text: `● ${JOB_LABEL[job].short}`, tone: CHIP.busy };
    if (m.jobError || stalledJob(m)) return { text: "AI 일 실패", tone: CHIP.failed };
    if (!m.endedAt) return { text: "녹음 중이거나 끊김", tone: CHIP.plain };
    if (m.closedAt) return { text: "✓ 마감", tone: CHIP.plain };
    return null;
  });
  const ready = !on
    ? "환경설정 › AI 사용 › 회의 받아쓰기 를 켜면 녹음할 수 있습니다."
    : !listen
      ? "받아쓰기 엔진이 없습니다. 환경설정 › AI 사용 에 Gemini 나 OpenAI 키를 넣어 주세요."
      : null;

  return (
    <Container>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">회의</h1>
        <Link href="/admin/settings#meeting-ai" className="text-sm text-muted underline underline-offset-4">
          받아쓰기 설정
        </Link>
      </div>
      <p className="mt-2 text-sm text-muted">
        회의를 녹음하며 받아씁니다. 지난 회의는 아래에 글로 남습니다.
      </p>

      <MeetingRecorder ready={ready} keepAudio={keepAudio} />
      {/* 녹음 파일 올리기(MYH-271) */}
      <RecordingUpload disabled={ready !== null} keepAudio={keepAudio} />

      <h2 className="mt-10 text-lg font-semibold">지난 회의</h2>
      {/* 뒤에서 AI 일을 하는 회의가 있으면 끝날 때까지 다시 읽는다 */}
      {list.some((m) => activeJob(m)) ? <RefreshWhile every={15_000} /> : null}
      {list.length === 0 ? (
        <p className="mt-3 text-sm text-muted">아직 없습니다.</p>
      ) : (
        <ul aria-label="회의 목록" className="mt-3 divide-y divide-border border-y border-border">
          {list.map((m, i) => {
            const chip = chips[i];
            const preview = summaryPreview(m.summary);
            const meta = [
              formatDateTime(m.startedAt),
              length(m.startedAt, m.endedAt, m.source),
              audio[i] > 0 ? `녹음 ${audioLabel(audio[i])}` : "",
            ].filter(Boolean);
            return (
              <li key={m.id}>
                <Link href={`/admin/ai/meetings/${m.id}`} className="block py-3 hover:bg-foreground/[0.03]">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="font-medium">{m.title}</span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted tabular-nums">
                      {meta.join(" · ")}
                      {chip ? <span className={`rounded-full px-2 py-0.5 ${chip.tone}`}>{chip.text}</span> : null}
                    </span>
                  </span>
                  {preview ? <span className="mt-1 line-clamp-2 block text-sm text-muted">{preview}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Container>
  );
}
