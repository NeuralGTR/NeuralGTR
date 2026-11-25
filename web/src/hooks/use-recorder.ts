"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { transcribe, whisperAvailable } from "@/lib/voice/transcribe";
import { toWav16k } from "@/lib/voice/wav";

/**
 * Voice input with the local Whisper server (nothing leaves this machine): records
 * the microphone, then sends the audio to /api/transcribe when the user stops.
 * `available` is false until the server answers, so callers can fall back.
 */
export function useRecorder(onText: (text: string) => void) {
  const [available, setAvailable] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const cb = useRef(onText);
  useEffect(() => {
    cb.current = onText;
  }, [onText]);

  useEffect(() => {
    if (typeof MediaRecorder === "undefined") return;
    void whisperAvailable().then(setAvailable);
  }, []);

  const start = useCallback(async () => {
    if (rec.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      setError("Microphone access was blocked.");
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
        const { text } = await transcribe(await toWav16k(new Blob(chunks, { type: r.mimeType })));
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
  }, []);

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

  return { available, recording, transcribing, error, start, stop, cancel };
}
