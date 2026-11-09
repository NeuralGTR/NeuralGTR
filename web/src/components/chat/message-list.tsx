"use client";

import { useEffect, useRef } from "react";

import type { ChatMessage, FinishReason } from "@/types/chat";

import { MessageBubble } from "./message-bubble";

interface MessageListProps {
  messages: ChatMessage[];
  isStreaming: boolean;
  lastFinish: FinishReason;
  modelName: string;
}

export function MessageList({ messages, isStreaming, lastFinish, modelName }: MessageListProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  if (!messages.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <h2 className="text-2xl font-semibold tracking-tight">NeuralGTR</h2>
        <p className="text-sm text-muted">{modelName ? `Chatting with ${modelName}` : "Connecting to the model server…"}</p>
      </div>
    );
  }

  const last = messages[messages.length - 1];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} isStreaming={isStreaming && m.id === last.id && m.role === "assistant"} />
        ))}
        {!isStreaming && lastFinish === "length" && last.role === "assistant" && (
          <p className="text-center text-xs text-muted">Reply cut off at the max-token limit.</p>
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
