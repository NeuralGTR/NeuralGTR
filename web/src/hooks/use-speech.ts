"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { speakableText } from "@/lib/voice/voice";

export { speakableText };

/** Read-aloud with the browser's built-in speech synthesis (runs on the device). */
export function useSpeech() {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const current = useRef<string | null>(null);

  const stop = useCallback(() => {
    if (!supported) return;
    current.current = null;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }, [supported]);

  const speak = useCallback(
    (id: string, markdown: string) => {
      if (!supported) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(speakableText(markdown));
      u.lang = navigator.language || "en-US";
      const done = () => {
        if (current.current === id) {
          current.current = null;
          setSpeakingId(null);
        }
      };
      u.onend = done;
      u.onerror = done;
      current.current = id;
      setSpeakingId(id);
      window.speechSynthesis.speak(u);
    },
    [supported],
  );

  // Stop talking when the page goes away.
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  return { supported, speakingId, speak, stop };
}
