"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef } from "react";

import { openPageCall, type CallEvent, type OpenCall, type RealtimeCall } from "@/lib/voice/realtime-call";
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
  /** The line of the call; the page's own WebRTC without one. */
  open?: OpenCall;
}

/** How long a call may run before it ends by itself (the user's key pays by the minute). */
const MAX_CALL_MS = 30 * 60_000;
/** How long connecting may take before it fails. */
const CONNECT_TIMEOUT_MS = 20_000;

/**
 * The driver of realtime voice (docs/product/web.md#realtime-voice): speech to speech with OpenAI's realtime model. The
 * call starts through our server (POST /api/voice/realtime), which adds the user's key, so the key never reaches the
 * page. The provider listens, decides when a turn ends and speaks; we show the state, put each turn's transcript in the
 * chat, and cut the reply off on a tap.
 */
export function useRealtimeVoice(options: RealtimeVoiceOptions) {
  const tr = useTranslations("chat.voiceMode.realtime");
  const [state, dispatch] = useReducer(transition, { status: "off" } as RealtimeState);
  const call = useRef<{ line: RealtimeCall | null; over: AbortController } | null>(null);
  const attempt = useRef(0);
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });

  const hangUp = useCallback(() => {
    call.current?.over.abort();
    call.current = null;
  }, []);

  const stop = useCallback(() => {
    hangUp();
    dispatch({ type: "end" });
  }, [hangUp]);

  const start = useCallback(async () => {
    // A second tap: this call goes on.
    if (call.current) return;
    const id = ++attempt.current;
    const over = new AbortController();
    const mine = { line: null as RealtimeCall | null, over };
    call.current = mine;
    dispatch({ type: "start", attempt: id });
    const fail = (error: string) => {
      if (over.signal.aborted) return;
      hangUp();
      dispatch({ type: "failed", attempt: id, error });
    };
    const slow = setTimeout(() => fail(tr("timedOut")), CONNECT_TIMEOUT_MS);
    const long = setTimeout(stop, MAX_CALL_MS);
    over.signal.addEventListener("abort", () => [slow, long].forEach(clearTimeout));
    const ask = async (line: object) => {
      const o = opts.current;
      const res = await fetch("/api/voice/realtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...line, model: o.model, voice: o.voice, realtimeModel: o.realtimeModel, transcribeModel: o.transcribeModel, language: o.language, instructions: o.instructions() }),
        signal: over.signal,
      }).catch((e: unknown) => {
        throw new Error(tr("couldntConnect", { error: e instanceof Error ? e.message : String(e) }));
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? tr("failedStatus", { status: String(res.status) }));
      return res.text();
    };
    const event = (e: CallEvent) => {
      if (over.signal.aborted) return;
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
        case "response.done": {
          // One that couldn't be made: the key has no credit left, or its limit is reached.
          const why = e.response?.status_details?.error;
          if (e.response?.status === "failed") fail(tr("providerError", { error: why?.message ?? why?.code ?? "none" }));
          return;
        }
        case "error":
          // The reply was made in full before the tap that stops it.
          if (e.error?.code === "response_cancel_not_active") return;
          return fail(tr("providerError", { error: e.error?.message ?? "none" }));
      }
    };
    const connected = () => {
      clearTimeout(slow);
      dispatch({ type: "connected", attempt: id });
    };
    try {
      mine.line = await (opts.current.open ?? openPageCall)(ask, { connected, event, failed: fail }, over.signal);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }, [hangUp, stop, tr]);

  /** Cuts the reply off (a tap on the circle). */
  const interrupt = useCallback(() => call.current?.line?.interrupt(), []);

  /** Loudness of the mic (or the voice while it speaks), 30 times a second, for the circle. */
  const onLevel = useCallback((cb: (level: number) => void) => {
    const id = setInterval(() => cb(call.current?.line?.level() ?? 0), 33);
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
