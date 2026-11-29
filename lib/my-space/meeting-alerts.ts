import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb, meetingChunks, meetings, remindersSent } from "@/lib/db";
import { decryptText } from "@/lib/security/secret-crypto";
import { site } from "@/lib/site";
import { notifyTelegram } from "@/lib/telegram/notify";

/**
 * 녹음 중인 회의를 1시간마다 알린다(MYH-288). 끝내기를 잊었거나 녹음이 멈춘 것을
 * 알 수 있게 받아쓴 조각 수와 마지막 받아쓰기 때를 함께 보낸다. 미리 알림 타이머가
 * 5분마다 부른다. 같은 시간을 두 번 보내지 않게 reminders_sent 에 열쇠를 넣는다
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** 이보다 오래 끝내지 않은 회의는 버려진 것으로 보고 더 알리지 않는다 */
const GIVE_UP_HOURS = 12;

/** 지금 알릴 시간(1, 2, …). 아직 1시간 전이거나 너무 오래됐으면 null */
export function hoursDue(startedAt: Date, now: Date) {
  const hours = Math.floor((now.getTime() - startedAt.getTime()) / HOUR);
  return hours >= 1 && hours <= GIVE_UP_HOURS ? hours : null;
}

export function meetingAlertMessage({
  id,
  title,
  hours,
  chunks,
  lastAt,
  now,
}: {
  id: number;
  title: string;
  hours: number;
  chunks: number;
  lastAt: Date | null;
  now: Date;
}) {
  const ago = lastAt ? Math.max(0, Math.round((now.getTime() - lastAt.getTime()) / MINUTE)) : null;
  const last =
    ago === null ? "아직 받아쓴 것이 없습니다" : ago <= 1 ? "방금 받아썼습니다" : `마지막 받아쓰기 ${ago}분 전`;
  const lines = [`🎙 회의 녹음 ${hours}시간째`, `회의: ${title}`, `받아쓴 조각 ${chunks}개 · ${last}`];
  // 30초마다 오는데 5분 넘게 없으면 녹음이 멈췄을 수 있다
  if (ago === null || ago > 5) lines.push("⚠️ 녹음이 멈췄을 수 있습니다. 화면을 확인하세요");
  lines.push("", `${site.url}/admin/ai/meetings/${id}`);
  return lines.join("\n");
}

function open(envelope: string) {
  try {
    return decryptText(envelope);
  } catch {
    return "(제목을 열 수 없음)";
  }
}

/** 한 번 돌기. 보낸 수를 돌려준다 */
export async function runMeetingAlerts(now = new Date()) {
  const db = getDb();
  const rows = await db
    .select({
      id: meetings.id,
      title: meetings.title,
      startedAt: meetings.startedAt,
      chunks: sql<number>`count(${meetingChunks.id})::int`,
      lastAt: sql<Date | null>`max(${meetingChunks.createdAt})`,
    })
    .from(meetings)
    .leftJoin(meetingChunks, eq(meetingChunks.meetingId, meetings.id))
    .where(
      and(
        isNull(meetings.endedAt),
        eq(meetings.source, "live"),
        gt(meetings.startedAt, new Date(now.getTime() - (GIVE_UP_HOURS + 1) * HOUR)),
      ),
    )
    .groupBy(meetings.id);
  let sent = 0;
  for (const row of rows) {
    const hours = hoursDue(row.startedAt, now);
    if (!hours) continue;
    const key = `meeting:${row.id}:${hours}`;
    const taken = await db.insert(remindersSent).values({ key }).onConflictDoNothing().returning();
    if (taken.length === 0) continue;
    const text = meetingAlertMessage({
      id: row.id,
      title: open(row.title),
      hours,
      chunks: row.chunks,
      lastAt: row.lastAt ? new Date(row.lastAt) : null,
      now,
    });
    if (await notifyTelegram(text)) sent += 1;
    // 보내지 못하면 열쇠를 빼서 다음 번(5분 뒤)에 다시
    else await db.delete(remindersSent).where(eq(remindersSent.key, key));
  }
  return sent;
}
