"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import { useVoiceMode, type VoiceStatus } from "@/hooks/use-voice-mode";
import type { Workspace } from "@/hooks/use-workspace";
import { modelWarm, waitStage } from "@/lib/chat/wait-status";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { waitLabel } from "@/lib/models/anywhere";
import { identityBlock } from "@/lib/models/identity";
import { localReady } from "@/lib/models/local-label";
import { externalModelId } from "@/lib/models/providers";
import { REALTIME_MODEL, REALTIME_VOICES, type RealtimeVoice } from "@/lib/voice/realtime-request";
import type { VoiceSound } from "@/lib/voice/sound";
import { onVoiceLoad, voiceLoad, type VoiceLoad } from "@/lib/voice/tts";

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

/**
 * Voice mode in a chat (docs/product/web.md#voice-mode), for the page (components/chat/voice-mode.tsx) and the native app
 * (lib/workspace/headless.ts, which gives its own `sound`): with the chat's model, or OpenAI's realtime one when that is on.
 */
export function useChatVoice(chat: Workspace["chat"], send: Workspace["chat"]["send"], sound?: VoiceSound) {
  const t = useTranslations("chat.voiceMode");
  // Voice mode speaks the reply while it is still being written (docs/product/web.md#voice-mode).
  const streamingReply = chat.isStreaming ? chat.active?.messages.findLast((m) => m.role === "assistant") : undefined;
  const liveId = streamingReply?.id;
  const liveContent = streamingReply?.content;
  const live = useMemo(() => (liveId !== undefined ? { id: liveId, content: liveContent ?? "" } : null), [liveId, liveContent]);
  const activeMessages = chat.active?.messages;
  const pipelineVoice = useVoiceMode({
    send,
    live,
    stopReply: chat.stop,
    naturalVoice: chat.settings.naturalVoice,
    language: chat.settings.voiceLanguage || "auto",
    model: chat.settings.model,
    history: () => activeMessages ?? [],
    sound,
  });
  // Realtime voice (docs/product/web.md#realtime-voice): speech to speech on the chat's OpenAI connection when it's on.
  const voiceModel = chat.models.find((m) => m.id === chat.settings.model);
  // It needs a page's WebRTC, so a sound of its own means the chat's model answers.
  const realtimeOn = !sound && chat.settings.realtimeVoice && voiceModel?.provider?.kind === "openai";
  const realtime = useRealtimeVoice({
    model: chat.settings.model,
    voice: (REALTIME_VOICES as readonly string[]).includes(chat.settings.realtimeVoiceName) ? (chat.settings.realtimeVoiceName as RealtimeVoice) : "marin",
    realtimeModel: chat.settings.realtimeModel ?? "",
    transcribeModel: chat.settings.realtimeTranscribeModel ?? "",
    language: chat.settings.voiceLanguage || "auto",
    instructions: () =>
      [
        voiceModel?.provider ? identityBlock({ id: externalModelId(voiceModel.provider.id, chat.settings.realtimeModel || REALTIME_MODEL), provider: voiceModel.provider }, "chat", desktopBridge() ? "desktop" : "web") : "",
        "The user is talking to you by voice and hears your replies spoken: answer the way you'd talk, briefly, with no Markdown, lists or links read out.",
        chat.settings.systemPrompt.trim() ? `The user's own instructions:\n${chat.settings.systemPrompt.trim()}` : "",
        activeMessages?.length
          ? `The chat so far (most recent last):\n${activeMessages
              .slice(-20)
              .map((m) => `${m.role === "user" ? "User" : "You"}: ${m.content.slice(0, 1500)}`)
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    onTurn: chat.addSpoken,
  });
  const voice = realtimeOn
    ? { ...pipelineVoice, ...realtime, detail: realtime.status === "starting" ? t("realtime.connecting") : null, since: 0, talkOver: true }
    : pipelineVoice;
  const { status, error, stop } = voice;
  const load = useVoiceLoad();
  const now = useNow(status === "thinking");
  const model = chat.models.find((m) => m.id === chat.settings.model);
  const provider = waitLabel(model);
  const searching = streamingReply?.search?.status === "searching" || streamingReply?.search?.status === "reading";
  const wait =
    status !== "thinking"
      ? null
      : searching
        ? { title: t("searchingTheWeb"), detail: undefined }
        : now && !liveContent
          ? waitStage(now - voice.since, { provider, warm: localReady(provider) ?? modelWarm(voice.since, provider) })
          : null;
  const label: Record<VoiceStatus, string> = {
    off: t("status.off"),
    starting: t("status.starting"),
    listening: t("status.listening"),
    hearing: t("status.listening"),
    transcribing: t("status.transcribing"),
    thinking: t("status.thinking"),
    speaking: t("status.speaking"),
  };
  const loading = !realtimeOn && chat.settings.naturalVoice && load.state === "loading";
  /** What the screen says: how it goes, and more about it. */
  const line = {
    label: label[status],
    title: error ?? (status === "starting" ? voice.detail : null) ?? wait?.title ?? label[status],
    note: error ? null : loading ? t("loadingVoice", { pct: load.progress !== undefined && load.progress < 1 ? Math.round(load.progress * 100) : -1 }) : (wait?.detail ?? null),
  };
  const { stop: stopReply } = chat;
  /** Ends it, with the reply being written. */
  const end = useCallback(() => {
    stop();
    stopReply();
  }, [stop, stopReply]);
  return { ...voice, line, end };
}

export type ChatVoice = ReturnType<typeof useChatVoice>;
