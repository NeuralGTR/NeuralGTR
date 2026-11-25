"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isRecognizerOutage, recognizerFailed } from "@/lib/voice/transcribe";

/** The parts of the Web Speech API recognizer we use (not in TypeScript's DOM types). */
interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognizerCtor = new () => Recognizer;

export function recognizerClass(): RecognizerCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Voice typing with the browser's speech recognition. `onText(final, interim)` gets
 * the finished words of this session and the words still being recognized.
 * Some browsers (e.g. Chrome) send the audio to their vendor's speech service. When that service can't be
 * reached ("network"), `onOutage` is called: voice input then switches to Whisper in the browser
 * (lib/voice/transcribe.ts).
 */
export function useDictation(onText: (finalText: string, interim: string) => void, onOutage?: () => void) {
  const Ctor = recognizerClass();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognizer | null>(null);
  const cb = useRef(onText);
  const outage = useRef(onOutage);
  useEffect(() => {
    cb.current = onText;
    outage.current = onOutage;
  }, [onText, onOutage]);

  /** Stops listening; words still being recognized are delivered first. */
  const stop = useCallback(() => rec.current?.stop(), []);

  /** Stops at once and drops anything not yet delivered (after sending, or when the user types). */
  const cancel = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    r.onresult = null;
    r.onerror = null;
    r.abort();
    rec.current = null;
    setListening(false);
  }, []);

  const start = useCallback(() => {
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      cb.current(finalText, interim);
    };
    r.onerror = (e) => {
      if (isRecognizerOutage(e.error)) {
        recognizerFailed();
        outage.current?.();
        setError("This browser's speech service can't be reached, so voice input now runs on this device. Tap the mic again (the first time loads the speech model).");
        return;
      }
      setError(e.error === "not-allowed" ? "Microphone access was blocked." : e.error === "no-speech" ? null : `Voice input error: ${e.error}`);
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
    };
    setError(null);
    rec.current = r;
    setListening(true);
    r.start();
  }, [Ctor]);

  useEffect(
    () => () => {
      const r = rec.current;
      if (r) {
        r.onresult = null;
        r.abort();
      }
    },
    [],
  );

  return { supported: !!Ctor, listening, error, start, stop, cancel };
}
