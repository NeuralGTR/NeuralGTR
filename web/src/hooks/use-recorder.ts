"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { speechEngine, transcribeSamples, type SpeechEngine } from "@/lib/voice/transcribe";
import { onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { toSamples16k } from "@/lib/voice/wav";

/**
 * Voice input by recording (lib/voice/transcribe.ts): records the microphone, then transcribes it with the local
 * Whisper server or with Whisper in this browser when the user stops; neither sends the audio to a speech
 * service. `available` is false while the browser's live recognizer is the engine, so callers use that instead.
 * `recheck` looks again (after the recognizer failed for good).
 */
export function useRecorder(onText: (text: string) => void) {
  const t = useTranslations("composer.errors");
  const [engine, setEngine] = useState<Exclude<SpeechEngine, "browser"> | null>(null);
  const available = engine !== null;
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const cb = useRef(onText);
  useEffect(() => {
    cb.current = onText;
  }, [onText]);

  const recheck = useCallback(() => {
    if (typeof MediaRecorder === "undefined") return;
    void speechEngine().then((e) => setEngine(e === "browser" ? null : e));
  }, []);
  useEffect(recheck, [recheck]);
  // Another transcription model may have been picked in Settings.
  useEffect(() => onDesktopEvent("local-models:changed", recheck), [recheck]);

  const start = useCallback(async () => {
    if (rec.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      setError(t("micBlocked"));
      return;
    }
    const r = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => chunks.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      rec.current = null;
      setRecording(false);
      if (!chunks.length) return;
      setTranscribing(true);
      try {
        const { text } = await transcribeSamples(await toSamples16k(new Blob(chunks, { type: r.mimeType })), 16000, { engine: engine ?? "server" });
        if (text) cb.current(text);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setTranscribing(false);
      }
    };
    rec.current = r;
    r.start();
    setRecording(true);
  }, [engine, t]);

  const stop = useCallback(() => rec.current?.stop(), []);

  /** Stops and throws the recording away. */
  const cancel = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    r.ondataavailable = null;
    r.onstop = () => r.stream.getTracks().forEach((t) => t.stop());
    r.stop();
    rec.current = null;
    setRecording(false);
  }, []);

  return { available, engine, recording, transcribing, error, start, stop, cancel, recheck };
}
