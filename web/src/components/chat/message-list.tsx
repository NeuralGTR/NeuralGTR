"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ArrowDownIcon } from "@/components/ui/icons";
import { useSpeech } from "@/hooks/use-speech";
import type { ChatMessage } from "@/types/chat";

import { chatEntries, sameTurn, turnReplies } from "@/lib/chat/tool-runs";

import { AppLiveView } from "./app-live-view";
import { MessageBubble, ToolRuns } from "./message-bubble";

/** Shared chats: who you are and what you may do (docs/product/sharing.md). */
export interface SharedListMode {
  meId: string;
  owner: boolean;
  onReport: (messageId: string) => void;
  onRemove: (messageId: string) => void;
}

interface MessageListProps {
  conversationId: string;
  messages: ChatMessage[];
  isStreaming: boolean;
  onRegenerate: () => void;
  modelMenu?: (writtenBy: string | undefined) => ReactNode;
  modelName?: (id: string) => string;
  onContinue: () => void;
  onEdit: (id: string, text: string) => void;
  onBranch: (id: string, to: number) => void;
  shared?: SharedListMode;
  /** The external provider of the chat's model, for the wait line; unset for our own servers. */
  provider?: string;
  /** Show [n] citations and source checks (Settings → Tools → Citation numbers). */
  citations?: boolean;
}

/** Within this many pixels of the bottom counts as "at the bottom" (keeps following the stream). */
const STICK_PX = 80;

export function MessageList({
  conversationId,
  messages,
  isStreaming,
  onRegenerate,
  modelMenu,
  modelName,
  onContinue,
  onEdit,
  onBranch,
  shared,
  provider,
  citations,
}: MessageListProps) {
  const t = useTranslations("chat.messageList");
  const speech = useSpeech();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const scrollToBottom = (behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
  };

  // Jump to the end when switching chats.
  const { stop: stopSpeech } = speech;
  useLayoutEffect(() => {
    stick.current = true;
    scrollToBottom();
    stopSpeech();
  }, [conversationId, stopSpeech]);

  // A new turn (send, regenerate, edit) always jumps to the end; streamed text is
  // followed only while the reader has not scrolled up.
  // Every turn appends a fresh reply with a new id; streaming only changes its text.
  const turnKey = messages[messages.length - 1]?.id ?? "";
  const prevTurn = useRef(turnKey);
  useEffect(() => {
    if (prevTurn.current !== turnKey) {
      prevTurn.current = turnKey;
      stick.current = true;
      setAtBottom(true);
    }
    if (stick.current) scrollToBottom();
  }, [messages, turnKey]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    stick.current = bottom;
    setAtBottom(bottom);
  };

  const last = messages[messages.length - 1];
  const entries = chatEntries(messages, isStreaming ? last.id : undefined);
  // The latest reply answers a message with files: its wait line says they are being read.
  const files = !!messages.findLast((m) => m.role === "user" && !m.codeRun)?.attachments?.length;
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} data-messages onScroll={onScroll} className="h-full overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col px-4 pt-4 pb-10 sm:px-6">
          {entries.map((e, i) => {
            // The parts of one turn (words before a search, the search, the answer) sit together; turns stand apart.
            const gap = i === 0 ? "" : sameTurn(entries[i - 1], e) ? "mt-2" : "mt-7";
            if (e.kind === "tools")
              return (
                <div key={e.id} className={gap}>
                  <ToolRuns runs={e.runs} />
                </div>
              );
            const m = e.message;
            const step = sameTurn(e, entries[i + 1]);
            // The turn's last reply carries the actions for every part of it (words, calls, more words).
            const parts = !step && m.role === "assistant" ? turnReplies(entries, i) : [];
            const turn = parts.length > 1 ? { parts, onBranch: (to: number) => onBranch(parts[0].id, to) } : undefined;
            const spoken = turn ? parts.map((p) => p.content).filter(Boolean).join("\n\n") : m.content;
            return (
              <div key={m.id} className={gap}>
                <MessageBubble
                  step={step}
                  turn={turn}
                  message={m}
                  isStreaming={isStreaming && m.id === last.id && m.role === "assistant"}
                  isLast={m.id === last.id && m.role === "assistant"}
                  busy={isStreaming}
                  onRegenerate={onRegenerate}
                  modelMenu={modelMenu}
                  modelName={modelName}
                  onContinue={onContinue}
                  onEdit={(text) => onEdit(m.id, text)}
                  onBranch={(to) => onBranch(m.id, to)}
                  provider={provider}
                  citations={citations}
                  files={files && m.id === last.id}
                  shared={
                    shared && {
                      // No author yet: written here and not on the server yet, so it is yours.
                      mine: !m.author || m.author.id === shared.meId,
                      author: m.author?.name,
                      canRemove: shared.owner || !m.author || m.author.id === shared.meId,
                      onReport: () => shared.onReport(m.id),
                      onRemove: () => shared.onRemove(m.id),
                    }
                  }
                  speech={
                    speech.supported
                      ? {
                          speaking: speech.speakingId === m.id,
                          toggle: () => (speech.speakingId === m.id ? speech.stop() : speech.speak(m.id, spoken)),
                        }
                      : undefined
                  }
                />
              </div>
            );
          })}
          {/* The app the model is using in the background, live while this reply runs (desktop app only). */}
          <AppLiveView active={isStreaming} className="mt-3" />
        </div>
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={() => {
            stick.current = true;
            scrollToBottom("smooth");
          }}
          aria-label={t("scrollToLatestMessage")}
          className="absolute bottom-3 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-pop hover:bg-surface"
        >
          <ArrowDownIcon size={16} />
        </button>
      )}
    </div>
  );
}
