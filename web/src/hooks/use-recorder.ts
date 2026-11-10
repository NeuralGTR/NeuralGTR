"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toWav16k } from "@/lib/wav";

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
    fetch("/api/transcribe")
      .then((r) => r.json() as Promise<{ available?: boolean }>)
      .then((j) => setAvailable(!!j.available))
      .catch(() => setAvailable(false));
  }, []);

  const start = useCallback(async () => {
    if (rec.current) return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
        const wav = await toWav16k(new Blob(chunks, { type: r.mimeType }));
        const res = await fetch("/api/transcribe", { method: "POST", body: wav, headers: { "Content-Type": "audio/wav" } });
        const json = (await res.json()) as { text?: string; error?: string };
        if (!res.ok) throw new Error(json.error ?? "Transcription failed.");
        if (json.text) cb.current(json.text);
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
