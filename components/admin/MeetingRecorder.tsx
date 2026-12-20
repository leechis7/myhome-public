"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  endMeetingAction,
  markGapAction,
  startMeetingAction,
  transcribeChunkAction,
} from "@/app/admin/ai/meetings/actions";
import AssistantReply from "@/components/admin/AssistantReply";
import { recognitionClass, type Recognition } from "@/lib/ai/speech-browser";
import { encodeWav, isSilent, joinSamples } from "@/lib/ai/wav";

/** 한 조각의 길이. 짧으면 자주 보내고, 길면 받아쓰기가 늦게 보인다 */
const CHUNK_MS = 30_000;
/**
 * 실시간 자막을 못 쓰는 기기의 조각 길이(MYH-265). 안드로이드 크롬은 마이크를 한
 * 곳만 잡게 해서, 녹음이 마이크를 쥐면 음성 인식이 「audio-capture」 로 꺼진다. 그때는
 * 자막 대신 받아쓰기를 자주 해서 글이 빨리 보이게 한다
 */
const SHORT_CHUNK_MS = 10_000;
const RATE = 16_000;
/**
 * 소리가 이만큼 안 들어오면 끊긴 것이다(MYH-286). 소리 처리는 0.25초마다 부른다 -
 * 화면이 꺼졌다 켜질 때 조금 밀리는 것은 끊김으로 치지 않는다
 */
const GAP_MS = 3_000;
/** 녹음하는 동안 마이크 · 소리 처리가 살아 있는지 이만큼마다 살핀다(전화가 오면 기기가 가져간다) */
const WATCH_MS = 3_000;
/** 소리 스레드에서 도는 파일(public/). 내용을 바꾸면 v 를 올린다 */
const WORKLET = "/meeting-recorder-worklet.js?v=1";

type WakeLock = { release(): Promise<void> };
type WakeNavigator = Navigator & { wakeLock?: { request(t: "screen"): Promise<WakeLock> } };

/** 화면 꺼짐을 막는다. 안 되는 브라우저 · 화면이 꺼진 동안은 null */
async function holdScreen() {
  try {
    return (await (navigator as WakeNavigator).wakeLock?.request("screen")) ?? null;
  } catch {
    return null;
  }
}

/**
 * 받아쓴 한 조각. at 은 녹음 시작부터 그 조각이 시작된 때(ms). command 는 「비서야 …」 로
 * 시킨 일(MYH-267). gap 은 녹음이 끊긴 구간(MYH-286)
 */
type Line = { seq: number; at: number; text: string; state: "wait" | "done" | "error" | "gap"; command?: string };

function mmss(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 회의 녹음(MYH-265). 마이크 소리를 16kHz 로 모아 30초마다 WAV 로 만들어 서버에
 * 보내고, 받아쓴 글을 아래에 쌓는다. 조용한 조각은 받아쓰지 않는다(녹음을 남길 때는
 * 녹음 파일에 빈틈이 생기지 않게 소리만 보낸다 - MYH-294). 녹음 중에는
 * 화면이 꺼지지 않게 하고(되는 브라우저에서), 떠나려 하면 한 번 묻는다.
 *
 * 화면이 꺼져도 이어 간다(MYH-286). 조각은 시계가 아니라 들어온 소리 길이로 끊는다 -
 * 화면이 꺼지면 브라우저가 시계를 늦추지만, 마이크가 살아 있으면(안드로이드) 소리는
 * 계속 들어온다. 다시 켜지면 화면 꺼짐 막기와 소리 처리를 되살리고, 마이크가 멈췄던
 * 구간(아이폰은 잠그면 멈춘다)은 대본에 「녹음 끊김」 으로 남긴다.
 * 소리는 남기지 않는다 - 받아쓴 글만 서버에 암호화해 둔다.
 *
 * 끊기지 않게(MYH-294): 소리는 소리 스레드(AudioWorklet)에서 모은다 - 화면이 바빠도
 * 놓치지 않는다. 안 되는 브라우저만 예전 방식(ScriptProcessor)으로 한다. 마이크의 소음
 * 제거 · 울림 제거는 끈다 - 통화용이라 회의실의 멀리 있는 작은 목소리를 잘라낸다.
 */
export default function MeetingRecorder({
  ready,
  keepAudio = false,
}: {
  ready: string | null;
  /** 녹음 파일을 서버에 남긴다(MYH-287). 다시 받아쓰기는 회의 화면의 버튼으로(MYH-294) */
  keepAudio?: boolean;
}) {
  const router = useRouter();
  const [meetingId, setMeetingId] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(ready);
  const [elapsed, setElapsed] = useState(0);

  const ctx = useRef<AudioContext | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const parts = useRef<Float32Array[]>([]);
  const seq = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** 지금 모으고 있는 조각의 소리 수 · 한 조각 길이(ms) · 마지막으로 소리가 들어온 때 */
  const gathered = useRef(0);
  const chunkMs = useRef(CHUNK_MS);
  const lastAudio = useRef(0);
  /** 마이크가 멈춘(mute) 때. 멈춘 마이크는 빈 소리를 보내 와 들어온 때로는 못 가려낸다 */
  const mutedAt = useRef(0);
  const source = useRef<MediaStreamAudioSourceNode | null>(null);
  const proc = useRef<AudioNode | null>(null);
  /** 소리 처리에서 손을 뗀다(끝낼 때 · 마이크를 다시 잡을 때) */
  const unhook = useRef<(() => void) | null>(null);
  /** 이 AudioContext 에 소리 스레드 파일을 올렸는가. 못 올렸으면 false */
  const worklet = useRef<Promise<boolean> | null>(null);
  const clock = useRef<ReturnType<typeof setInterval> | null>(null);
  const wake = useRef<WakeLock | null>(null);
  /** 끊긴 적이 있다 - 화면을 켜 두라고 알린다 */
  const [gapped, setGapped] = useState(false);
  /** 마이크 · 소리 처리를 저절로 되살리지 못했다 - 「녹음 이어 가기」 를 누르게 한다(전화 등, MYH-294) */
  const [stalled, setStalled] = useState(false);
  /** 되살리는 중(겹쳐 부르지 않게) */
  const reviving = useRef(false);
  /**
   * 실시간 자막: 브라우저 음성 인식이 말하는 대로 바로 쓴다(덜 정확, 남기지 않는다).
   * 30초마다 Gemini 가 받아쓴 글이 아래에 쌓이면 자막은 비운다. 인식은 1분쯤이면
   * 스스로 끝나서, 녹음 중이면 다시 켠다. 인식이 없는 브라우저(파이어폭스)는 30초 글만
   */
  const [caption, setCaption] = useState("");
  const live = useRef<Recognition | null>(null);
  const keepLive = useRef(false);
  /** 자막을 못 쓰는 기기라 짧게 받아쓰는 중인가 */
  const [shortChunks, setShortChunks] = useState(false);
  const meetingRef = useRef<number | null>(null);
  const began = useRef(0);
  const chunkStart = useRef(0);
  const quickEnds = useRef(0);
  const openedAt = useRef(0);

  /** 자막을 접고 10초마다 받아쓰기로 바꾼다 */
  const fallBack = () => {
    if (!keepLive.current) return;
    keepLive.current = false;
    live.current?.abort();
    setCaption("");
    setShortChunks(true);
    chunkMs.current = SHORT_CHUNK_MS;
  };

  const startCaption = () => {
    const Klass = recognitionClass();
    if (!Klass || !keepLive.current) return;
    const r = new Klass();
    r.lang = "ko-KR";
    r.interimResults = true;
    r.continuous = true;
    r.onresult = (e) =>
      setCaption(
        Array.from(e.results)
          .map((res) => res[0]?.transcript ?? "")
          .join(" ")
          .slice(-400),
      );
    r.onstart = () => {
      openedAt.current = Date.now();
    };
    r.onerror = (e) => {
      // 마이크를 녹음과 나눠 쓰지 못하는 기기(안드로이드 크롬) · 막힌 경우
      if (["audio-capture", "not-allowed", "service-not-allowed"].includes(e.error)) fallBack();
    };
    r.onend = () => {
      if (!keepLive.current) return;
      // 켜자마자 끝나기를 되풀이하면 이 기기는 안 되는 것이다
      quickEnds.current = Date.now() - openedAt.current < 1500 ? quickEnds.current + 1 : 0;
      if (quickEnds.current >= 3) fallBack();
      else setTimeout(startCaption, 300);
    };
    live.current = r;
    try {
      r.start();
    } catch {
      // 이미 켜져 있다
    }
  };

  // 화면을 떠나면 자막 인식도 끈다
  useEffect(
    () => () => {
      keepLive.current = false;
      live.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (!recording) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [recording]);

  /** 모은 소리를 한 조각으로 보낸다. 차례를 지키려고 줄을 세운다 */
  const flush = (id: number) => {
    const samples = joinSamples(parts.current);
    parts.current = [];
    gathered.current = 0;
    const n = seq.current++;
    const at = chunkStart.current;
    chunkStart.current = Date.now() - began.current;
    setCaption("");
    if (samples.length === 0) return;
    // 조용한 조각은 받아쓰지 않는다. 녹음을 남길 때는 소리만 보낸다 - 빈틈 없이 이어지게
    const silent = isSilent(samples);
    if (silent && !keepAudio) return;
    if (!silent) setLines((now) => [...now, { seq: n, at, text: "", state: "wait" }]);
    const wav = new Blob([encodeWav(samples, ctx.current?.sampleRate ?? RATE)], { type: "audio/wav" });
    queue.current = queue.current.then(async () => {
      const form = new FormData();
      form.set("meetingId", String(id));
      form.set("seq", String(n));
      form.set("at", String(at));
      form.set("audio", new File([wav], `${n}.wav`, { type: "audio/wav" }));
      if (silent) {
        form.set("silent", "1");
        await transcribeChunkAction(form).catch(() => {});
        return;
      }
      const r = await transcribeChunkAction(form).catch(
        () => ({ error: "보내지 못했습니다." }) as { text?: string; command?: string; error?: string },
      );
      setLines((now) =>
        now.map((l) =>
          l.seq === n
            ? { ...l, text: r.text ?? r.error ?? "", state: r.error ? "error" : "done", command: r.command }
            : l,
        ),
      );
    });
  };

  /** 끊긴 구간을 대본에 남긴다. from · to 는 녹음 시작부터의 ms */
  const markGap = (id: number, from: number, to: number) => {
    const n = seq.current++;
    const text = `[녹음 끊김 ${mmss(from)}–${mmss(to)}]`;
    setGapped(true);
    setLines((now) => [...now, { seq: n, at: from, text, state: "gap" }]);
    queue.current = queue.current.then(() => markGapAction(id, n, from, to).then(() => {}, () => {}));
  };

  /** 마이크가 멈췄다 돌아왔으면 그 구간을 적는다 */
  const closeMute = (id: number) => {
    if (!mutedAt.current) return;
    const now = Date.now();
    const from = mutedAt.current;
    mutedAt.current = 0;
    // 잠깐 멈칫한 것은 끊김으로 치지 않는다
    if (now - from < GAP_MS) return;
    flush(id);
    markGap(id, from - began.current, now - began.current);
    chunkStart.current = now - began.current;
    // 다음 소리가 들어올 때 onAudio 가 같은 구간을 또 적지 않게
    lastAudio.current = 0;
  };

  /**
   * 소리 처리가 0.25초마다 부른다. 한 조각이 차면 보낸다. now 는 그 소리가 들어온 때 -
   * 소리 스레드가 잰 것이라, 화면이 바빠 늦게 받아도 끊김으로 잘못 적지 않는다
   */
  const onAudio = (id: number, data: Float32Array, rate: number, now = Date.now()) => {
    // 마이크가 멈췄던 것이면 closeMute 가 적는다
    if (lastAudio.current && now - lastAudio.current > GAP_MS && !mutedAt.current) {
      // 끊기기 전까지 모은 것을 먼저 보내고, 빈 구간을 적는다
      flush(id);
      markGap(id, lastAudio.current - began.current, now - began.current);
      chunkStart.current = now - began.current;
    }
    lastAudio.current = now;
    if (mutedAt.current) return;
    parts.current.push(data);
    gathered.current += data.length;
    if (gathered.current >= (rate * chunkMs.current) / 1000) flush(id);
  };

  /** 마이크를 소리 처리에 잇는다. 처음과, 마이크가 끊겨 다시 잡을 때 */
  const connect = async (id: number, audio: AudioContext) => {
    stream.current = await navigator.mediaDevices.getUserMedia({
      // 소음 제거 · 울림 제거는 통화용이다 - 멀리 앉은 사람의 작은 말소리를 소음으로 보고
      // 잘라내 녹음이 뚝뚝 끊긴다(MYH-294). 작은 소리를 키워 주는 것만 켠다
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
    });
    unhook.current?.();
    source.current?.disconnect();
    proc.current?.disconnect();
    const track = stream.current.getAudioTracks()[0];
    if (track) {
      track.onmute = track.onended = () => {
        if (!mutedAt.current) mutedAt.current = Date.now();
      };
      track.onunmute = () => closeMute(id);
    }
    const src = audio.createMediaStreamSource(stream.current);
    worklet.current ??= audio.audioWorklet
      ? audio.audioWorklet.addModule(WORKLET).then(
          () => true,
          () => false,
        )
      : Promise.resolve(false);
    let node: AudioNode;
    if (await worklet.current) {
      const w = new AudioWorkletNode(audio, "meeting-recorder", { numberOfInputs: 1, numberOfOutputs: 1 });
      w.port.onmessage = (e: MessageEvent<{ samples: Float32Array; at: number }>) =>
        onAudio(id, e.data.samples, audio.sampleRate, e.data.at);
      unhook.current = () => {
        w.port.onmessage = null;
      };
      node = w;
    } else {
      // 소리 스레드를 못 쓰는 브라우저. 화면과 같은 스레드라 화면이 바쁘면 소리를 놓칠 수 있다
      const p = audio.createScriptProcessor(4096, 1, 1);
      p.onaudioprocess = (e) => onAudio(id, new Float32Array(e.inputBuffer.getChannelData(0)), audio.sampleRate);
      unhook.current = () => {
        p.onaudioprocess = null;
      };
      node = p;
    }
    src.connect(node);
    // 소리를 내지는 않지만(빈 소리), 이어 두어야 브라우저가 계속 돌린다
    node.connect(audio.destination);
    source.current = src;
    proc.current = node;
  };

  /**
   * 마이크 · 소리 처리를 되살린다(MYH-286 · MYH-294). 화면이 꺼졌다 켜질 때만이 아니라 전화가 와서
   * 기기가 마이크를 가져갔다 돌려줄 때도 - 통화는 화면을 끄지 않고 끝나기도 한다. 멈춘 동안은
   * 녹음할 수 없고(기기가 막는다) 그 구간은 대본에 「녹음 끊김」 으로 적는다.
   * 저절로 안 되면 stalled - iOS 는 사람이 눌러야 소리 처리를 다시 켠다
   */
  const revive = async (byHand = false) => {
    const id = meetingRef.current;
    const audio = ctx.current;
    if (id === null || !audio || reviving.current) return;
    const track = stream.current?.getAudioTracks()[0];
    const broken = audio.state !== "running" || !track || track.readyState === "ended" || track.muted;
    if (!broken) {
      closeMute(id);
      setStalled(false);
      return;
    }
    reviving.current = true;
    try {
      // 언제 멈췄는지 모르면 마지막으로 소리가 들어온 때부터로 친다
      if (!mutedAt.current) mutedAt.current = lastAudio.current || Date.now();
      if (audio.state !== "running") await audio.resume().catch(() => {});
      const now = stream.current?.getAudioTracks()[0];
      // 통화가 끝나면 마이크가 저절로 돌아오기도 한다(unmute). 저절로는 끝난(ended) 마이크만,
      // 사람이 누르면 멈춘(muted) 마이크도 새로 잡는다
      if (!now || now.readyState === "ended" || (byHand && now.muted)) {
        stream.current?.getTracks().forEach((t) => t.stop());
        await connect(id, audio).catch(() => {});
      }
      const after = stream.current?.getAudioTracks()[0];
      const ok = audio.state === "running" && !!after && after.readyState === "live" && !after.muted;
      if (ok) closeMute(id);
      setStalled(!ok);
    } finally {
      reviving.current = false;
    }
  };

  // 화면이 다시 켜지거나 돌아오면, 그리고 몇 초마다 살핀다. 소리 처리가 멈추면(전화) 바로 적는다
  useEffect(() => {
    if (!recording) return;
    const onVisible = async () => {
      if (document.visibilityState !== "visible") return;
      // 화면 꺼짐 막기는 화면이 꺼지면 브라우저가 스스로 푼다
      if (!wake.current || (wake.current as WakeLock & { released?: boolean }).released) {
        wake.current = await holdScreen();
      }
      void revive();
    };
    const onFocus = () => void revive();
    const audio = ctx.current;
    const onState = () => {
      if (audio && audio.state !== "running" && !mutedAt.current) mutedAt.current = lastAudio.current || Date.now();
    };
    audio?.addEventListener("statechange", onState);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    const watch = setInterval(() => {
      if (document.visibilityState === "visible") void revive();
    }, WATCH_MS);
    return () => {
      audio?.removeEventListener("statechange", onState);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      clearInterval(watch);
    };
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setError(null);
    const made = await startMeetingAction();
    if (!made.id) {
      setError(made.error ?? "회의를 시작하지 못했습니다.");
      return;
    }
    const id = made.id;
    const audio = new AudioContext({ sampleRate: RATE });
    worklet.current = null;
    parts.current = [];
    gathered.current = 0;
    lastAudio.current = 0;
    mutedAt.current = 0;
    began.current = Date.now();
    chunkStart.current = 0;
    try {
      await connect(id, audio);
    } catch {
      await audio.close().catch(() => {});
      setError("마이크를 쓸 수 없습니다. 브라우저에서 마이크를 허용해 주세요.");
      await endMeetingAction(made.id);
      return;
    }
    ctx.current = audio;
    seq.current = 0;
    setMeetingId(made.id);
    setLines([]);
    setElapsed(0);
    setRecording(true);
    setShortChunks(false);
    setGapped(false);
    setStalled(false);
    quickEnds.current = 0;
    meetingRef.current = id;
    keepLive.current = recognitionClass() !== null;
    chunkMs.current = keepLive.current ? CHUNK_MS : SHORT_CHUNK_MS;
    if (keepLive.current) startCaption();
    else setShortChunks(true);
    clock.current = setInterval(() => setElapsed(Math.floor((Date.now() - began.current) / 1000)), 1000);
    wake.current = await holdScreen();
  };

  const stop = async () => {
    if (!meetingId) return;
    setStopping(true);
    keepLive.current = false;
    live.current?.abort();
    setCaption("");
    if (clock.current) clearInterval(clock.current);
    unhook.current?.();
    closeMute(meetingId);
    flush(meetingId);
    stream.current?.getTracks().forEach((t) => t.stop());
    await ctx.current?.close().catch(() => {});
    await wake.current?.release().catch(() => {});
    await queue.current;
    await endMeetingAction(meetingId);
    setRecording(false);
    setStopping(false);
    router.push(`/admin/ai/meetings/${meetingId}`);
  };

  const clockText = mmss(elapsed * 1000);

  return (
    <section aria-label="회의 녹음" className="mt-6 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-3">
        {recording ? (
          <>
            <span className="flex items-center gap-2 text-sm font-medium text-red-600 dark:text-red-400">
              <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-red-600" />
              녹음 중 <span className="tabular-nums">{clockText}</span>
            </span>
            <button
              type="button"
              onClick={stop}
              disabled={stopping}
              className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
            >
              {stopping ? "마무리하는 중…" : "■ 회의 끝"}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={ready !== null}
            className="rounded-lg bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50"
          >
            🎙 회의 시작
          </button>
        )}
        <p className="text-xs text-muted">
          말하는 대로 회색 자막이 바로 보이고, 30초마다 정확히 받아쓴 글이 쌓입니다. 「비서야, … 할 일로 넣어」 처럼 부르면 그 자리에서 카드를 띄웁니다.
          {keepAudio
            ? "녹음 파일은 암호화해 남겨 두고, 회의 화면에서 듣거나 다시 받아쓰거나 지울 수 있습니다."
            : "소리는 남기지 않고 글만 암호화해 둡니다."}{" "}
          녹음한다는 것을 참석자에게 알려 주세요.
        </p>
      </div>
      {recording && shortChunks ? (
        <p role="status" className="mt-3 text-xs text-muted">
          이 기기에서는 실시간 자막을 쓸 수 없어(녹음과 마이크를 나눠 쓰지 못합니다) 대신 10초마다 받아씁니다.
        </p>
      ) : null}
      {recording && gapped ? (
        <p role="status" className="mt-3 text-xs text-muted">
          화면이 꺼지거나 전화가 온 동안 이 기기가 마이크를 멈춰 녹음이 끊겼습니다. 끊긴 구간은 대본에 표시해 둡니다.
          화면을 켜 둔 채로 두면 끊기지 않습니다. 전화는 받는 동안 녹음할 수 없고, 끊으면 이어서 녹음합니다.
        </p>
      ) : null}
      {recording && stalled ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-red-600 dark:text-red-400">
          <span>녹음이 멈췄습니다(전화 등으로 기기가 마이크를 가져갔습니다).</span>
          <button
            type="button"
            onClick={() => void revive(true)}
            className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background"
          >
            녹음 이어 가기
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {recording || lines.length ? (
        <ol aria-label="받아쓴 대본" aria-live="polite" className="mt-4 space-y-2 text-sm">
          {lines.length === 0 && !caption ? (
            <li className="text-muted">첫 {shortChunks ? "10" : "30"}초를 기다리는 중…</li>
          ) : null}
          {lines.map((l) => (
            <li key={l.seq} className="flex gap-3">
              <span className="w-12 shrink-0 text-xs text-muted tabular-nums">{mmss(l.at)}</span>
              <div className="min-w-0 flex-1">
                <span
                  className={`whitespace-pre-wrap ${
                    l.state === "wait" || l.state === "gap"
                      ? "text-muted"
                      : l.state === "error"
                        ? "text-red-600 dark:text-red-400"
                        : ""
                  }`}
                >
                  {l.state === "wait" ? "받아쓰는 중…" : l.text || "(말 없음)"}
                </span>
                {l.command ? (
                  <div aria-label="비서에게 시킨 일" className="mt-1.5 rounded-lg bg-foreground/[0.06] px-3 py-2 text-xs">
                    <AssistantReply content={`🤖 ${l.command}`} />
                  </div>
                ) : null}
              </div>
            </li>
          ))}
          {recording && caption ? (
            <li aria-label="실시간 자막" className="flex gap-3 text-muted italic">
              <span className="w-12 shrink-0 text-xs not-italic">지금</span>
              <span>{caption}</span>
            </li>
          ) : null}
        </ol>
      ) : null}
    </section>
  );
}
