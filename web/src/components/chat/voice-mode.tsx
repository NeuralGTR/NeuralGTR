"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { CloseIcon, WaveIcon } from "@/components/ui/icons";
import { useDismiss } from "@/hooks/use-dismiss";
import type { VoiceStatus } from "@/hooks/use-voice-mode";
import { localReady } from "@/lib/models/local-label";
import { onVoiceLoad, voiceLoad, type VoiceLoad } from "@/lib/voice/tts";
import { modelWarm, waitStage } from "@/lib/chat/wait-status";

interface VoiceModeProps {
  status: VoiceStatus;
  /** What is starting ("Starting speech recognition…"). */
  detail: string | null;
  error: string | null;
  heard: string;
  /** When the current reply was asked for (status "thinking"). */
  since: number;
  /** The external provider's name, for the waiting text (undefined: our own GTR servers). */
  provider?: string;
  /** The reply is searching the web first (Auto search), which is what the wait is. */
  searching?: boolean;
  /** The reply's first words have arrived (speech starts with its first sentence). */
  answering?: boolean;
  naturalVoice: boolean;
  /** Talking over the reply stops it (else only a tap does). */
  talkOver: boolean;
  /** Microphone (or, while speaking, voice) loudness, 30 times a second. */
  onLevel: (cb: (level: number) => void) => () => void;
  onInterrupt: () => void;
  onEnd: () => void;
}


function useVoiceLoad(): VoiceLoad {
  const [load, setLoad] = useState(voiceLoad);
  useEffect(() => onVoiceLoad(setLoad), []);
  return load;
}

/** Ticks once a second while `on`, for the waiting text. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/** Full-screen overlay for hands-free voice mode (docs/product/web.md#voice-mode). */
export function VoiceMode({ status, detail, error, heard, since, provider, searching, answering, naturalVoice, talkOver, onLevel, onInterrupt, onEnd }: VoiceModeProps) {
  const t = useTranslations("chat.voiceMode");
  // Escape ends voice mode, as its End button does.
  const screen = useRef<HTMLDivElement>(null);
  useDismiss(true, onEnd, screen);
  const LABEL: Record<VoiceStatus, string> = {
    off: t("status.off"),
    starting: t("status.starting"),
    listening: t("status.listening"),
    hearing: t("status.listening"),
    transcribing: t("status.transcribing"),
    thinking: t("status.thinking"),
    speaking: t("status.speaking"),
  };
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
  const load = useVoiceLoad();
  const now = useNow(status === "thinking");
  const wait = status === "thinking" && searching ? { title: t("searchingTheWeb"), detail: undefined } : status === "thinking" && now && !answering ? waitStage(now - since, { provider, warm: localReady(provider) ?? modelWarm(since, provider) }) : null;
  const busy = status === "starting" || status === "transcribing" || status === "thinking";
  const title = error ?? (status === "starting" ? detail : null) ?? wait?.title ?? LABEL[status];
  const note =
    !error && naturalVoice && load.state === "loading"
      ? t("loadingVoice", { pct: load.progress !== undefined && load.progress < 1 ? Math.round(load.progress * 100) : -1 })
      : !error && wait?.detail
        ? wait.detail
        : null;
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
        aria-label={status === "speaking" || status === "thinking" ? t("stopTheReply") : LABEL[status]}
        className={`flex h-36 w-36 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-[0_0_0_14px_var(--accent-soft)] transition-transform duration-100 sm:h-40 sm:w-40 ${
          busy ? "animate-pulse" : ""
        } ${status === "speaking" || status === "thinking" ? "cursor-pointer" : "cursor-default"}`}
      >
        <WaveIcon size={56} />
      </button>
      <div className="flex min-h-24 w-full max-w-xl flex-col items-center gap-2 text-center">
        <p role="status" aria-live="polite" className="text-lg font-medium">
          {title}
        </p>
        {status === "speaking" && !error && <p className="text-sm text-muted">{talkOver ? t("talkOrTapThe") : t("tapTheCircleTo")}</p>}
        {note && <p className="max-w-sm text-sm text-muted">{note}</p>}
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
