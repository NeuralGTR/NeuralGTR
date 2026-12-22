"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { localVoice, localVoiceNow } from "@/lib/voice/local-voice";
import { createSpeaker } from "@/lib/voice/tts";
import { sentences, speakableText } from "@/lib/voice/voice";

export { speakableText };

/** Read-aloud on the device: with the local speech model picked in NeuralGTR Desktop, else the browser's speech synthesis. */
export function useSpeech() {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const local = useRef<AbortController | null>(null);
  // Known by the time Read aloud is clicked.
  useEffect(() => void localVoice(), []);

  const stop = useCallback(() => {
    if (!supported) return;
    current.current = null;
    local.current?.abort();
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }, [supported]);

  const speak = useCallback(
    (id: string, markdown: string) => {
      if (!supported) return;
      local.current?.abort();
      window.speechSynthesis.cancel();
      const done = () => {
        if (current.current === id) {
          current.current = null;
          setSpeakingId(null);
        }
      };
      if (localVoiceNow().speakWith) {
        const talk = new AbortController();
        local.current = talk;
        const speaker = createSpeaker({ natural: true, signal: talk.signal });
        current.current = id;
        setSpeakingId(id);
        for (const s of sentences(speakableText(markdown), 120)) speaker.say(s);
        void speaker.end().then(() => !talk.signal.aborted && done());
        return;
      }
      const u = new SpeechSynthesisUtterance(speakableText(markdown));
      u.lang = navigator.language || "en-US";
      u.onend = done;
      u.onerror = done;
      current.current = id;
      setSpeakingId(id);
      window.speechSynthesis.speak(u);
    },
    [supported],
  );

  // Stop talking when the page goes away.
  useEffect(
    () => () => {
      local.current?.abort();
      window.speechSynthesis?.cancel();
    },
    [],
  );

  return { supported, speakingId, speak, stop };
}
