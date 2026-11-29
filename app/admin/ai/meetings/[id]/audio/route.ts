import { meetingAudioFile } from "@/lib/my-space/meeting-audio";
import { isAdmin } from "@/lib/security/auth";
import { hasSecretKey } from "@/lib/security/secret-crypto";

/**
 * 회의 녹음 듣기(MYH-287). 남겨 둔 30초 조각들을 이어 WAV 로 준다. 관리자만. 앞뒤로
 * 옮겨 들을 수 있게 Range 를 받는다 - 한 번에 많아야 4MB 만 보낸다
 */
const MAX_RANGE = 4 * 1024 * 1024;

export async function GET(request: Request, { params }: RouteContext<"/admin/ai/meetings/[id]/audio">) {
  if (!hasSecretKey() || !(await isAdmin())) return new Response(null, { status: 404 });
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return new Response(null, { status: 404 });
  const { total, read } = await meetingAudioFile(id);
  if (total === 0) return new Response(null, { status: 404 });
  const headers = {
    "content-type": "audio/wav",
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
  };
  const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = Math.min(total, MAX_RANGE) - 1;
  if (range) {
    if (range[1] === "" && range[2] !== "") {
      // 끝에서 몇 바이트
      start = Math.max(0, total - Number(range[2]));
      end = total - 1;
    } else {
      start = Number(range[1] || 0);
      end = range[2] ? Number(range[2]) : total - 1;
    }
    if (start >= total || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${total}` } });
    }
    end = Math.min(end, total - 1, start + MAX_RANGE - 1);
  } else if (total <= MAX_RANGE) {
    return new Response(new Uint8Array(await read(0, total - 1)), {
      headers: { ...headers, "content-length": String(total) },
    });
  }
  const body = await read(start, end);
  return new Response(new Uint8Array(body), {
    status: 206,
    headers: { ...headers, "content-length": String(body.length), "content-range": `bytes ${start}-${end}/${total}` },
  });
}
