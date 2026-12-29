"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { CloseIcon, WaveIcon } from "@/components/ui/icons";
import { useDismiss } from "@/hooks/use-dismiss";
import type { ChatVoice } from "@/hooks/use-chat-voice";
import type { VoiceStatus } from "@/hooks/use-voice-mode";

interface VoiceModeProps {
  status: VoiceStatus;
  /** What it says (hooks/use-chat-voice.ts). */
  line: ChatVoice["line"];
  heard: string;
  /** Says how to stop the reply while it speaks. */
  tapHint: boolean;
  /** Talking over the reply stops it (else only a tap does). */
  talkOver: boolean;
  /** Microphone (or, while speaking, voice) loudness, 30 times a second. */
  onLevel: (cb: (level: number) => void) => () => void;
  onInterrupt: () => void;
  onEnd: () => void;
}

/** Full-screen overlay for hands-free voice mode (docs/product/web.md#voice-mode). */
export function VoiceMode({ status, line, heard, tapHint, talkOver, onLevel, onInterrupt, onEnd }: VoiceModeProps) {
  const t = useTranslations("chat.voiceMode");
  // Escape ends voice mode, as its End button does.
  const screen = useRef<HTMLDivElement>(null);
  useDismiss(true, onEnd, screen);
  const circle = useRef<HTMLButtonElement>(null);
  const live = status === "listening" || status === "hearing" || status === "speaking";
  // The circle follows the loudness without re-rendering anything.
  useEffect(
    () =>
      onLevel((level) => {
        const el = circle.current;
        if (el) el.style.transform = `scale(${live ? 1 + Math.min(1, level * 12) * 0.35 : 1})`;
      }),
    [onLevel, live],
  );
  const busy = status === "starting" || status === "transcribing" || status === "thinking";
  return (
    <div
      ref={screen}
      role="dialog"
      aria-modal
      aria-label={t("voiceMode")}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 bg-background/95 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] backdrop-blur"
    >
      <button
        ref={circle}
        type="button"
        onClick={status === "speaking" || status === "thinking" ? onInterrupt : undefined}
        aria-label={status === "speaking" || status === "thinking" ? t("stopTheReply") : line.label}
        className={`flex h-36 w-36 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-[0_0_0_14px_var(--accent-soft)] transition-transform duration-100 sm:h-40 sm:w-40 ${
          busy ? "animate-pulse" : ""
        } ${status === "speaking" || status === "thinking" ? "cursor-pointer" : "cursor-default"}`}
      >
        <WaveIcon size={56} />
      </button>
      <div className="flex min-h-24 w-full max-w-xl flex-col items-center gap-2 text-center">
        <p role="status" aria-live="polite" className="text-lg font-medium">
          {line.title}
        </p>
        {status === "speaking" && tapHint && <p className="text-sm text-muted">{talkOver ? t("talkOrTapThe") : t("tapTheCircleTo")}</p>}
        {line.note && <p className="max-w-sm text-sm text-muted">{line.note}</p>}
        {heard && <p className="line-clamp-3 text-sm text-muted">“{heard}”</p>}
      </div>
      <button
        type="button"
        onClick={onEnd}
        className="flex min-h-11 items-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm hover:bg-hover"
      >
        <CloseIcon size={16} />
        {t("endVoiceMode")}
      </button>
    </div>
  );
}
