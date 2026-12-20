/**
 * 녹음 파일 하나를 통째로 받아쓴다(MYH-271). 30초 조각(lib/ai/transcribe.ts)과 달리
 * 길다 - 한 시간 회의면 받아쓴 글이 수만 자라 답 길이를 넉넉히 둔다. 18MB 가 넘으면
 * Gemini Files API 로 올려 쓰고, 다 쓰면 바로 지운다(소리를 남기지 않는다).
 */

import { LISTEN_MODELS, meter, type GeminiBody } from "@/lib/ai/gemini";
import type { Usage } from "@/lib/ai/prices";

const API = "https://generativelanguage.googleapis.com";
const INLINE_MAX = 18 * 1024 * 1024;

const PROMPT = `이 녹음을 한국어로 들리는 그대로 받아써라. 다른 말은 붙이지 마라.
말하는 사람이 바뀌거나 이야기가 바뀌면 빈 줄로 나눠라. 알아들을 수 없는 곳은 (…) 로 둔다.`;

type Part = { inline_data: { mime_type: string; data: string } } | { file_data: { mime_type: string; file_uri: string } };

async function upload(bytes: Buffer, type: string, key: string) {
  const start = await fetch(`${API}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": key,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.length),
      "X-Goog-Upload-Header-Content-Type": type,
      "content-type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "meeting" } }),
  });
  const url = start.headers.get("x-goog-upload-url");
  if (!start.ok || !url) throw new Error(`올리기 시작 실패 ${start.status}`);
  const done = await fetch(url, {
    method: "POST",
    headers: { "X-Goog-Upload-Command": "upload, finalize", "X-Goog-Upload-Offset": "0" },
    body: new Uint8Array(bytes),
  });
  const file = ((await done.json()) as { file?: { name: string; uri: string; state?: string } }).file;
  if (!done.ok || !file) throw new Error(`올리기 실패 ${done.status}`);
  // 소리 파일은 Google 이 잠깐 다듬은 뒤(PROCESSING) 쓸 수 있다
  for (let i = 0; i < 60 && file.state === "PROCESSING"; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const r = await fetch(`${API}/v1beta/${file.name}`, { headers: { "x-goog-api-key": key } });
    file.state = ((await r.json()) as { state?: string }).state;
  }
  if (file.state === "FAILED") throw new Error("Google 이 파일을 읽지 못했다");
  return file;
}

async function remove(name: string, key: string) {
  await fetch(`${API}/v1beta/${name}`, { method: "DELETE", headers: { "x-goog-api-key": key } }).catch(() => {});
}

/**
 * 용어집(MYH-287)이 있으면 그 표기로 적게 한다. before 는 앞 덩어리에서 받아쓴 글의 끝
 * (회의 녹음을 9분씩 다시 받아쓸 때) - 흐름만 잡고 다시 적지 않게 한다
 */
export function filePrompt(glossary = "", before = "") {
  const lines = [PROMPT];
  const terms = glossary.trim();
  if (terms) lines.push(`\n이 회의에 자주 나오는 이름 · 용어다. 비슷하게 들리면 이 표기로 적어라:\n${terms}`);
  const tail = before.trim().slice(-400);
  if (tail) lines.push(`\n바로 앞부분에서 받아쓴 글의 끝이다. 흐름을 잡는 데만 쓰고 다시 적지 마라:\n${tail}`);
  return lines.join("\n");
}

export async function transcribeFile(
  bytes: Buffer,
  type: string,
  key: string,
  {
    inlineMax = INLINE_MAX,
    glossary = "",
    before = "",
    models = LISTEN_MODELS,
    onUsage,
  }: {
    inlineMax?: number;
    glossary?: string;
    before?: string;
    models?: readonly string[];
    onUsage?: (u: Usage) => void;
  } = {},
) {
  let uploaded: { name: string; uri: string } | null = null;
  try {
    let part: Part;
    if (bytes.length <= inlineMax) {
      part = { inline_data: { mime_type: type, data: bytes.toString("base64") } };
    } else {
      uploaded = await upload(bytes, type, key);
      part = { file_data: { mime_type: type, file_uri: uploaded.uri } };
    }
    let last = "";
    // 모델마다 기다리는 한도. 소리 길이(16kHz 16비트 WAV 기준)만큼, 적어도 2분 · 많아야 15분.
    // 붐비는 모델은 답 없이 붙잡고 있기도 해서 넘기면 다음 모델로 간다(MYH-287)
    const wait = Math.min(15 * 60_000, Math.max(120_000, Math.round(bytes.length / 32)));
    for (const model of models) {
      let res: Response;
      try {
        res = await fetch(`${API}/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: filePrompt(glossary, before) }, part] }],
            generationConfig: { temperature: 0, maxOutputTokens: 65_536 },
          }),
          signal: AbortSignal.timeout(wait),
        });
      } catch (error) {
        if (!(error instanceof Error && error.name === "TimeoutError")) throw error;
        last = `${model} 시간 넘김`;
        continue;
      }
      if (!res.ok) {
        last = `${model} ${res.status}`;
        if (res.status === 429 || res.status === 404 || res.status >= 500) continue;
        break;
      }
      const body = (await res.json()) as GeminiBody;
      meter(body, model, onUsage);
      return (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
    }
    throw new Error(`받아쓰기 실패 ${last}`);
  } finally {
    if (uploaded) await remove(uploaded.name, key);
  }
}

/**
 * 받아쓴 글을 조각으로(빈 줄마다). OpenAI 는 빈 줄 없이 한 덩어리로 주기도 해서(MYH-289)
 * 긴 문단은 문장 끝에서 soft 자 안쪽으로 나누고, 그래도 긴 것은 max 자로 자른다
 */
export function splitTranscript(text: string, max = 2000, soft = Math.min(500, max)) {
  const out: string[] = [];
  const hard = (piece: string) => {
    for (let i = 0; i < piece.length; i += max) out.push(piece.slice(i, i + max));
  };
  for (const para of text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (para.length <= soft) {
      out.push(para);
      continue;
    }
    let piece = "";
    for (const sentence of para.split(/(?<=[.?!。？！])\s+/)) {
      if (piece && piece.length + 1 + sentence.length > soft) {
        hard(piece);
        piece = sentence;
      } else {
        piece = piece ? `${piece} ${sentence}` : sentence;
      }
    }
    if (piece) hard(piece);
  }
  return out;
}
