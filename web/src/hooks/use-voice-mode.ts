"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { recognizerClass } from "@/hooks/use-dictation";
import { speak, warmUpVoice } from "@/lib/tts";
import { createEndpointer, rms } from "@/lib/voice";
import { toWav16k } from "@/lib/wav";

export type VoiceStatus = "off" | "listening" | "hearing" | "transcribing" | "thinking" | "speaking";

/** Records one turn: from the first word until the user stops talking. Resolves with the audio, or null when aborted. */
async function recordTurn(signal: AbortSignal, onSpeech: () => void, onLevel: (l: number) => void): Promise<Blob | null> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const ep = createEndpointer();
  const block = new Float32Array(analyser.fftSize);
  return new Promise((resolve) => {
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
        resolve(keep && chunks.length ? new Blob(chunks, { type: rec.mimeType }) : null);
      };
      rec.stop();
    };
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(block);
      const level = rms(block);
      onLevel(level);
      const ev = ep.push(level, performance.now());
      if (ev === "speech") onSpeech();
      if (ev === "end") finish(true);
    }, 50);
    signal.addEventListener("abort", () => finish(false));
    rec.start();
  });
}

/** One turn with the browser's recognizer (when local Whisper is not running). */
function recognizeTurn(signal: AbortSignal, onSpeech: () => void): Promise<string> {
  const Ctor = recognizerClass();
  if (!Ctor) return Promise.reject(new Error("Voice input is not available in this browser."));
  return new Promise((resolve, reject) => {
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = false;
    r.interimResults = true;
    let text = "";
    r.onresult = (e) => {
      onSpeech();
      text = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript).join("");
    };
    r.onerror = (e) => (e.error === "no-speech" || e.error === "aborted" ? null : reject(new Error(`Voice input error: ${e.error}`)));
    r.onend = () => resolve(text.trim());
    signal.addEventListener("abort", () => r.abort());
    r.start();
  });
}

async function transcribe(audio: Blob): Promise<string> {
  const wav = await toWav16k(audio);
  const res = await fetch("/api/transcribe", { method: "POST", body: wav, headers: { "Content-Type": "audio/wav" } });
  const json = (await res.json()) as { text?: string; error?: string };
  if (!res.ok) throw new Error(json.error ?? "Transcription failed.");
  return (json.text ?? "").trim();
}

/**
 * Hands-free conversation: listen until the user stops talking, transcribe (local
 * Whisper, else the browser's recognizer), send, read the reply aloud, listen again.
 * `send` returns the reply text.
 */
export function useVoiceMode(send: (text: string) => Promise<string | undefined>, naturalVoice: boolean) {
  const [status, setStatus] = useState<VoiceStatus>("off");
  const [error, setError] = useState<string | null>(null);
  const [heard, setHeard] = useState("");
  const [level, setLevel] = useState(0);
  const session = useRef<AbortController | null>(null);
  const speaking = useRef<AbortController | null>(null);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const stop = useCallback(() => {
    session.current?.abort();
    session.current = null;
    speaking.current?.abort();
    setError(null);
    setStatus("off");
    setLevel(0);
  }, []);

  /** Stops the reply being read aloud and listens again. */
  const interrupt = useCallback(() => speaking.current?.abort(), []);

  const start = useCallback(async () => {
    if (session.current) return;
    const s = new AbortController();
    session.current = s;
    setError(null);
    setHeard("");
    if (naturalVoice) warmUpVoice();
    const whisper = await fetch("/api/transcribe")
      .then((r) => r.json() as Promise<{ available?: boolean }>)
      .then((j) => !!j.available && typeof MediaRecorder !== "undefined")
      .catch(() => false);
    try {
      while (!s.signal.aborted) {
        setStatus("listening");
        let text: string;
        if (whisper) {
          const audio = await recordTurn(s.signal, () => setStatus("hearing"), setLevel);
          setLevel(0);
          if (!audio || s.signal.aborted) break;
          setStatus("transcribing");
          text = await transcribe(audio);
        } else {
          text = await recognizeTurn(s.signal, () => setStatus("hearing"));
        }
        if (s.signal.aborted) break;
        // Whisper writes non-speech as "[BLANK_AUDIO]", "(music)" and the like.
        if (!text || /^[[(].*[\])]$/.test(text)) continue;
        setHeard(text);
        setStatus("thinking");
        const reply = await sendRef.current(text);
        if (s.signal.aborted || !reply) continue;
        setStatus("speaking");
        const talk = new AbortController();
        speaking.current = talk;
        s.signal.addEventListener("abort", () => talk.abort());
        await speak(reply, talk.signal, naturalVoice);
        speaking.current = null;
      }
    } catch (e) {
      setError(e instanceof Error ? (e.name === "NotAllowedError" ? "Microphone access was blocked." : e.message) : String(e));
    } finally {
      if (session.current === s) session.current = null;
      setStatus("off");
      setLevel(0);
    }
  }, [naturalVoice]);

  useEffect(() => () => session.current?.abort(), []);

  return { status, error, heard, level, start, stop, interrupt };
}
