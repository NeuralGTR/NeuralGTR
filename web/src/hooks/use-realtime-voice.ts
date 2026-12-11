"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef } from "react";

import { transition, voiceStatus, type RealtimeState } from "@/lib/voice/realtime-machine";
import type { RealtimeVoice } from "@/lib/voice/realtime-request";

export interface RealtimeVoiceOptions {
  /** The chat's `ext:` model id on an OpenAI connection: its key starts the call. */
  model: string;
  voice: RealtimeVoice;
  /** The realtime model and the transcription model ("" for the defaults the server uses). */
  realtimeModel: string;
  transcribeModel: string;
  /** "auto" or a language code (Settings → Voice → Speech language). */
  language: string;
  /** The call's instructions: who the model is and the chat so far. */
  instructions: () => string;
  /** A finished spoken turn, added to the chat as text. */
  onTurn: (role: "user" | "assistant", text: string) => void;
}

/** How long a call may run before it ends by itself (the user's key pays by the minute). */
const MAX_CALL_MS = 30 * 60_000;
/** How long connecting may take before it fails. */
const CONNECT_TIMEOUT_MS = 20_000;

interface Call {
  pc: RTCPeerConnection;
  mic: MediaStream;
  audio: HTMLAudioElement;
  channel: RTCDataChannel;
  ctx: AudioContext;
  analysers: { mic: AnalyserNode; out?: AnalyserNode };
  timers: ReturnType<typeof setTimeout>[];
}

/**
 * The driver of realtime voice (docs/product/web.md#realtime-voice): speech to speech with OpenAI's realtime model
 * over WebRTC. The offer goes through our server (POST /api/voice/realtime), which adds the user's key, so the key
 * never reaches the page. The provider listens, decides when a turn ends and speaks; we show the state, put each
 * turn's transcript in the chat, and cut the reply off on a tap.
 */
export function useRealtimeVoice(options: RealtimeVoiceOptions) {
  const tr = useTranslations("chat.voiceMode.realtime");
  const [state, dispatch] = useReducer(transition, { status: "off" } as RealtimeState);
  const call = useRef<Call | null>(null);
  const attempt = useRef(0);
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });

  const hangUp = useCallback(() => {
    const c = call.current;
    call.current = null;
    if (!c) return;
    c.timers.forEach(clearTimeout);
    c.channel.close();
    c.pc.close();
    c.mic.getTracks().forEach((t) => t.stop());
    c.audio.srcObject = null;
    void c.ctx.close().catch(() => {});
  }, []);

  const stop = useCallback(() => {
    hangUp();
    dispatch({ type: "end" });
  }, [hangUp]);

  const start = useCallback(async () => {
    const id = ++attempt.current;
    // Claimed before the first await (web/AGENTS.md): a second tap is a no-op in the machine.
    dispatch({ type: "start", attempt: id });
    const fail = (error: string) => {
      if (attempt.current !== id) return;
      hangUp();
      dispatch({ type: "failed", attempt: id, error });
    };
    if (typeof RTCPeerConnection === "undefined") return fail(tr("needsWebRtc"));
    if (!navigator.mediaDevices?.getUserMedia) return fail(tr("needsHttps"));
    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      return fail(tr("micBlocked"));
    }
    if (attempt.current !== id) return void mic.getTracks().forEach((t) => t.stop());
    const pc = new RTCPeerConnection();
    const audio = new Audio();
    audio.autoplay = true;
    const ctx = new AudioContext();
    const micAnalyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(mic).connect(micAnalyser);
    const channel = pc.createDataChannel("oai-events");
    const c: Call = { pc, mic, audio, channel, ctx, analysers: { mic: micAnalyser }, timers: [] };
    call.current = c;
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0];
      const out = ctx.createAnalyser();
      ctx.createMediaStreamSource(e.streams[0]).connect(out);
      c.analysers.out = out;
    };
    pc.addTrack(mic.getTracks()[0], mic);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") fail(tr("dropped"));
    };
    channel.onopen = () => dispatch({ type: "connected", attempt: id });
    channel.onmessage = (m) => {
      let e: { type?: string; transcript?: string; error?: { message?: string } };
      try {
        e = JSON.parse(String(m.data));
      } catch {
        return;
      }
      switch (e.type) {
        case "input_audio_buffer.speech_started":
          return dispatch({ type: "speech-started", attempt: id });
        case "input_audio_buffer.speech_stopped":
          return dispatch({ type: "speech-stopped", attempt: id });
        case "conversation.item.input_audio_transcription.completed":
          if (e.transcript?.trim()) {
            dispatch({ type: "heard", attempt: id, text: e.transcript.trim() });
            opts.current.onTurn("user", e.transcript);
          }
          return;
        case "output_audio_buffer.started":
          return dispatch({ type: "reply-started", attempt: id });
        case "output_audio_buffer.stopped":
        case "output_audio_buffer.cleared":
          return dispatch({ type: "reply-done", attempt: id });
        case "response.output_audio_transcript.done":
          if (e.transcript?.trim()) opts.current.onTurn("assistant", e.transcript);
          return;
        case "error":
          return fail(tr("providerError", { error: e.error?.message ?? "none" }));
      }
    };
    c.timers.push(
      setTimeout(() => {
        if (pc.connectionState !== "connected") fail(tr("timedOut"));
      }, CONNECT_TIMEOUT_MS),
      setTimeout(stop, MAX_CALL_MS),
    );
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const o = opts.current;
      const res = await fetch("/api/voice/realtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: o.model, sdp: offer.sdp, voice: o.voice, realtimeModel: o.realtimeModel, transcribeModel: o.transcribeModel, language: o.language, instructions: o.instructions() }),
      });
      if (!res.ok) return fail(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? tr("failedStatus", { status: String(res.status) }));
      const answer = await res.text();
      if (attempt.current !== id) return;
      await pc.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (e) {
      fail(tr("couldntConnect", { error: e instanceof Error ? e.message : String(e) }));
    }
  }, [hangUp, stop, tr]);

  /** Cuts the reply off (a tap on the circle). */
  const interrupt = useCallback(() => {
    const ch = call.current?.channel;
    if (ch?.readyState !== "open") return;
    ch.send(JSON.stringify({ type: "response.cancel" }));
    ch.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
  }, []);

  /** Loudness of the mic (or the voice while it speaks), 30 times a second, for the circle. */
  const onLevel = useCallback((cb: (level: number) => void) => {
    const buf = new Float32Array(1024);
    const id = setInterval(() => {
      const c = call.current;
      const a = c?.analysers.out && c.audio.srcObject ? c.analysers.out : c?.analysers.mic;
      if (!a) return cb(0);
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      cb(Math.sqrt(sum / buf.length));
    }, 33);
    return () => clearInterval(id);
  }, []);

  useEffect(() => hangUp, [hangUp]);

  return {
    status: voiceStatus(state),
    error: state.status === "failed" ? state.error : null,
    heard: state.status === "live" ? state.heard : "",
    start,
    stop,
    interrupt,
    onLevel,
  };
}
