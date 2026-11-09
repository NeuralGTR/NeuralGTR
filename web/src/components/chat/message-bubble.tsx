import type { ChatMessage } from "@/types/chat";

import { AttachmentChip } from "./attachment-chip";

interface MessageBubbleProps {
  message: ChatMessage;
  isStreaming: boolean;
}

export function MessageBubble({ message, isStreaming }: MessageBubbleProps) {
  const isUser = message.role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
          isUser ? "bg-accent text-accent-foreground" : "bg-surface text-foreground"
        }`}
      >
        {!!message.attachments?.length && (
          <div className={`flex flex-wrap gap-1.5 ${message.content ? "mb-2" : ""}`}>
            {message.attachments.map((a) => (
              <AttachmentChip key={a.id} attachment={a} tone={isUser ? "accent" : "default"} />
            ))}
          </div>
        )}
        {message.content}
        {isStreaming && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-muted align-middle" />}
        {!message.content && !message.attachments?.length && !isStreaming && <span className="text-muted">(empty reply)</span>}
      </div>
    </div>
  );
}
