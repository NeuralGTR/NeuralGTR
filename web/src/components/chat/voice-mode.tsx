"use client";

import { CloseIcon, WaveIcon } from "@/components/ui/icons";
import type { VoiceStatus } from "@/hooks/use-voice-mode";

interface VoiceModeProps {
  status: VoiceStatus;
  error: string | null;
  heard: string;
  /** Microphone loudness (RMS) while listening. */
  level: number;
  onInterrupt: () => void;
  onEnd: () => void;
}

const LABEL: Record<VoiceStatus, string> = {
  off: "Voice mode ended",
  listening: "Listening…",
  hearing: "Listening…",
  transcribing: "Got it…",
  thinking: "Thinking…",
  speaking: "Speaking (tap to interrupt)",
};

/** Full-screen overlay for hands-free voice mode. */
export function VoiceMode({ status, error, heard, level, onInterrupt, onEnd }: VoiceModeProps) {
  const scale = 1 + Math.min(1, level * 12) * 0.5;
  const busy = status === "transcribing" || status === "thinking";
  return (
    <div role="dialog" aria-modal aria-label="Voice mode" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 bg-background/95 px-6 backdrop-blur">
      <button
        type="button"
        onClick={status === "speaking" ? onInterrupt : undefined}
        aria-label={status === "speaking" ? "Interrupt" : LABEL[status]}
        className={`flex h-40 w-40 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-[0_0_0_14px_var(--accent-soft)] transition-transform duration-100 ${
          busy ? "animate-pulse" : ""
        } ${status === "speaking" ? "cursor-pointer" : "cursor-default"}`}
        style={{ transform: `scale(${status === "hearing" || status === "listening" ? scale : status === "speaking" ? 1.08 : 1})` }}
      >
        <WaveIcon size={56} />
      </button>
      <div className="flex max-w-xl flex-col items-center gap-2 text-center">
        <p role="status" className="text-lg font-medium">
          {error ?? LABEL[status]}
        </p>
        {heard && <p className="line-clamp-3 text-sm text-muted">“{heard}”</p>}
      </div>
      <button
        type="button"
        onClick={onEnd}
        className="flex items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm hover:bg-hover"
      >
        <CloseIcon size={16} />
        End voice mode
      </button>
    </div>
  );
}
