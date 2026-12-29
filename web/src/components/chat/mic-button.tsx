"use client";

import { useTranslations } from "next-intl";

import { MicIcon } from "@/components/ui/icons";
import type { VoiceInput } from "@/hooks/use-voice-input";

/** The mic beside a message box (chats and Code); nothing where neither way to listen works. */
export function MicButton({ voice, disabled = false }: { voice: VoiceInput; disabled?: boolean }) {
  const t = useTranslations("composer.voice");
  if (!voice.supported) return null;
  return (
    <button
      type="button"
      onClick={voice.toggle}
      disabled={disabled || voice.transcribing}
      aria-label={voice.listening ? t("stop") : t("input")}
      data-tip="mic"
      aria-pressed={voice.listening}
      title={voice.listening ? t("stop") : t("inputTitle", { engine: voice.engine })}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 @max-md:h-10 @max-md:w-10 ${
        voice.listening ? "animate-pulse bg-accent-soft text-accent-ink" : "text-muted hover:bg-hover hover:text-foreground"
      }`}
    >
      <MicIcon size={18} />
    </button>
  );
}
