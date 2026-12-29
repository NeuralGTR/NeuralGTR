"use client";

import { useRef } from "react";

import { useDictation } from "@/hooks/use-dictation";
import { useRecorder } from "@/hooks/use-recorder";
import { withSpoken } from "@/lib/voice/spoken-text";

/**
 * The mic of a message box (the chat's and Code's), over the two ways to listen: Whisper (the local server, or in this
 * browser where the browser's recognizer can't work: the desktop app), else the browser's recognizer, until its speech
 * service turns out unreachable (lib/voice/transcribe.ts). Spoken words are added after what the box already holds.
 */
export function useVoiceInput(text: string, setText: (next: string | ((text: string) => string)) => void) {
  // The recognizer sends the whole session again with each result, so it writes after what was there when it started.
  const base = useRef("");
  const recorder = useRecorder((spoken) => setText((t) => withSpoken(t, spoken)));
  const dictation = useDictation((finalText, interim) => setText(withSpoken(base.current, finalText + interim)), recorder.recheck);
  const listening = recorder.available ? recorder.recording : dictation.listening;

  return {
    supported: recorder.available || dictation.supported,
    engine: recorder.engine ?? ("browser" as const),
    listening,
    transcribing: recorder.transcribing,
    error: recorder.error || (recorder.recording ? null : dictation.error),
    toggle: () => {
      if (recorder.available) return recorder.recording ? recorder.stop() : void recorder.start();
      if (dictation.listening) return dictation.stop();
      base.current = text;
      dictation.start();
    },
    /** The user typed: typing takes over from the live recognizer, whose next result would overwrite it. */
    typed: () => {
      if (dictation.listening) dictation.cancel();
    },
    /** The message was sent: drop any words still in flight, so they can't land in the cleared box. */
    cancel: () => {
      if (dictation.listening) dictation.cancel();
      if (recorder.recording) recorder.cancel();
    },
  };
}

export type VoiceInput = ReturnType<typeof useVoiceInput>;
