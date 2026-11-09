"use client";

import { useState, type KeyboardEvent } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { EditIcon, RefreshIcon } from "@/components/ui/icons";
import type { ChatMessage } from "@/types/chat";

import { AttachmentChip } from "./attachment-chip";
import { Markdown } from "./markdown";

interface MessageBubbleProps {
  message: ChatMessage;
  isStreaming: boolean;
  /** Last assistant reply: always shows its actions and offers Regenerate. */
  isLast: boolean;
  busy: boolean;
  onRegenerate: () => void;
  onEdit: (text: string) => void;
}

const actionBtn =
  "flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40";

export function MessageBubble({ message, isStreaming, isLast, busy, onRegenerate, onEdit }: MessageBubbleProps) {
  return message.role === "user" ? (
    <UserMessage message={message} busy={busy} onEdit={onEdit} />
  ) : (
    <AssistantMessage message={message} isStreaming={isStreaming} isLast={isLast} busy={busy} onRegenerate={onRegenerate} />
  );
}

function UserMessage({ message, busy, onEdit }: Pick<MessageBubbleProps, "message" | "busy" | "onEdit">) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  const save = () => {
    if (!draft.trim()) return;
    setEditing(false);
    onEdit(draft);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <div className="flex justify-end">
        <div className="w-full rounded-3xl border border-border bg-surface p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
            aria-label="Edit message"
            className="field-sizing-content max-h-72 min-h-12 w-full resize-none bg-transparent px-2 py-1 text-[16px] leading-7 outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full px-3.5 py-1.5 text-sm font-medium hover:bg-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!draft.trim() || busy}
              className="rounded-full bg-foreground px-3.5 py-1.5 text-sm font-medium text-background disabled:opacity-40"
            >
              Send
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      {!!message.attachments?.length && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {message.attachments.map((a) => (
            <AttachmentChip key={a.id} attachment={a} />
          ))}
        </div>
      )}
      {message.content && (
        <div className="max-w-[85%] rounded-3xl bg-surface px-4.5 py-2.5 text-[16px] leading-7 break-words whitespace-pre-wrap">
          {message.content}
        </div>
      )}
      <div className="flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
        {message.content && <CopyButton text={message.content} className={actionBtn} />}
        <button
          type="button"
          onClick={() => {
            setDraft(message.content);
            setEditing(true);
          }}
          disabled={busy}
          aria-label="Edit message"
          title="Edit"
          className={actionBtn}
        >
          <EditIcon size={15} />
        </button>
      </div>
    </div>
  );
}

function AssistantMessage({
  message,
  isStreaming,
  isLast,
  busy,
  onRegenerate,
}: Pick<MessageBubbleProps, "message" | "isStreaming" | "isLast" | "busy" | "onRegenerate">) {
  const waiting = isStreaming && !message.content;
  return (
    <div className="group flex flex-col gap-1">
      {waiting ? (
        <div className="flex h-7 items-center gap-1" aria-label="GTR is thinking" role="status">
          {[0, 1, 2].map((i) => (
            <span key={i} className="typing-dot h-2 w-2 rounded-full bg-muted" style={{ animationDelay: `${i * 0.16}s` }} />
          ))}
        </div>
      ) : message.content ? (
        <Markdown text={message.content} />
      ) : (
        <p className="text-muted italic">(empty reply)</p>
      )}
      {!isStreaming && (
        <div
          className={`-ml-1.5 flex gap-0.5 transition-opacity ${
            isLast ? "" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
          }`}
        >
          {message.content && <CopyButton text={message.content} className={actionBtn} />}
          {isLast && (
            <button type="button" onClick={onRegenerate} disabled={busy} aria-label="Regenerate reply" title="Regenerate" className={actionBtn}>
              <RefreshIcon size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
