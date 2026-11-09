"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";

import { estimateTokens, messageText, readAttachment } from "@/lib/attachments";
import type { Attachment } from "@/types/chat";

import { AttachmentChip } from "./attachment-chip";

interface ComposerProps {
  disabled: boolean;
  isStreaming: boolean;
  /** Model context window in tokens, if the server reports it. */
  contextLength?: number;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
}

export function Composer({ disabled, isStreaming, contextLength, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const canSend = !disabled && !isStreaming && reading === 0 && (!!text.trim() || attachments.length > 0);
  const tokens = estimateTokens(messageText({ content: text, attachments }));
  const tooLong = !!contextLength && attachments.length > 0 && tokens > contextLength;

  const addFiles = async (files: Iterable<File>) => {
    setError(null);
    for (const file of files) {
      setReading((n) => n + 1);
      try {
        const a = await readAttachment(file);
        setAttachments((list) => [...list, a]);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setReading((n) => n - 1);
      }
    }
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSend) return;
    onSend(text, attachments);
    setText("");
    setAttachments([]);
    setError(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      void addFiles(Array.from(e.clipboardData.files));
    }
  };

  const onDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragging(false);
    void addFiles(Array.from(e.dataTransfer.files));
  };

  return (
    <form
      onSubmit={submit}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className="mx-auto w-full max-w-3xl px-4 pb-4"
    >
      <div
        className={`rounded-2xl border bg-surface p-2 focus-within:border-muted ${dragging ? "border-accent" : "border-border"}`}
      >
        {(attachments.length > 0 || reading > 0) && (
          <div className="flex flex-wrap gap-2 px-1 pb-2">
            {attachments.map((a) => (
              <AttachmentChip key={a.id} attachment={a} onRemove={() => setAttachments((l) => l.filter((x) => x.id !== a.id))} />
            ))}
            {reading > 0 && <span className="px-1 py-1 text-xs text-muted">Reading file…</span>}
          </div>
        )}
        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={disabled}
            aria-label="Attach files"
            title="Attach text, code or PDF files"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-background hover:text-foreground disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept=".pdf,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            rows={1}
            placeholder={dragging ? "Drop files to attach" : "Message NeuralGTR"}
            aria-label="Message"
            className="max-h-48 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted field-sizing-content"
          />
          {isStreaming ? (
            <button type="button" onClick={onStop} className="h-10 rounded-xl bg-foreground px-4 text-sm font-medium text-background">
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              className="h-10 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-40"
            >
              Send
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-center text-xs text-red-500">{error}</p>}
      {tooLong && (
        <p className="mt-2 text-center text-xs text-amber-600">
          Attachments are about {tokens.toLocaleString()} tokens; this model reads {contextLength?.toLocaleString()} at once,
          so only the end will be seen.
        </p>
      )}
      <p className="mt-2 text-center text-xs text-muted">Small experimental model. Answers can be wrong.</p>
    </form>
  );
}
