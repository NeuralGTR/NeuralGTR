"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";

import { ArrowUpIcon, GlobeIcon, MicIcon, PlusIcon, StopIcon } from "@/components/ui/icons";
import { useDictation } from "@/hooks/use-dictation";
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
  placeholder?: string;
  autoFocus?: boolean;
  /** Changes when the active chat changes; refocuses the input. */
  focusKey?: string;
  /** Web search toggle; omitted hides the button. */
  webSearch?: { on: boolean; toggle: () => void };
}

export function Composer({
  disabled,
  isStreaming,
  contextLength,
  onSend,
  onStop,
  placeholder = "Message GTR",
  autoFocus = false,
  focusKey,
  webSearch,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Voice typing appends to whatever was in the box when the mic was turned on.
  const dictationBase = useRef("");
  const dictation = useDictation((finalText, interim) => {
    const base = dictationBase.current;
    const spoken = (finalText + interim).trim();
    setText(base && spoken ? `${base} ${spoken}` : base + spoken);
  });
  const toggleMic = () => {
    if (dictation.listening) return dictation.stop();
    dictationBase.current = text.trimEnd();
    dictation.start();
  };

  useEffect(() => {
    // Skip on touch screens, where focusing pops up the keyboard.
    if (window.matchMedia("(pointer: fine)").matches) textRef.current?.focus();
  }, [focusKey]);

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
    // Drop any words still in flight, so they can't land in the cleared box.
    if (dictation.listening) dictation.cancel();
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
      className="w-full"
    >
      <div
        className={`rounded-[26px] border bg-background shadow-[var(--shadow)] transition-colors focus-within:border-muted/50 ${
          dragging ? "border-accent border-dashed" : "border-border"
        }`}
      >
        {(attachments.length > 0 || reading > 0) && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {attachments.map((a) => (
              <AttachmentChip key={a.id} attachment={a} onRemove={() => setAttachments((l) => l.filter((x) => x.id !== a.id))} />
            ))}
            {reading > 0 && (
              <span className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs text-muted">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent" />
                Reading file…
              </span>
            )}
          </div>
        )}
        <textarea
          ref={textRef}
          value={text}
          onChange={(e) => {
            // Typing takes over from voice input; otherwise the next result would overwrite it.
            if (dictation.listening) dictation.cancel();
            setText(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={1}
          autoFocus={autoFocus}
          placeholder={dragging ? "Drop files to attach" : dictation.listening ? "Listening…" : placeholder}
          aria-label="Message"
          className="field-sizing-content block max-h-60 min-h-14 w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[16px] leading-6 outline-none placeholder:text-muted"
        />
        <div className="flex items-center justify-between px-2.5 pb-2.5">
          <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={disabled}
            aria-label="Attach files"
            title="Attach text, code or PDF files"
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40"
          >
            <PlusIcon size={20} />
          </button>
          {webSearch && (
            <button
              type="button"
              onClick={webSearch.toggle}
              aria-pressed={webSearch.on}
              aria-label="Search the web"
              title={webSearch.on ? "Always searching the web (click for automatic)" : "Always search the web before answering"}
              className={`flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors ${
                webSearch.on ? "border border-border bg-hover text-foreground" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <GlobeIcon size={18} />
              <span className={webSearch.on ? "" : "max-sm:hidden"}>Search</span>
            </button>
          )}
          </div>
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
          <div className="flex items-center gap-1.5">
          {dictation.supported && (
            <button
              type="button"
              onClick={toggleMic}
              disabled={disabled}
              aria-label={dictation.listening ? "Stop voice input" : "Voice input"}
              aria-pressed={dictation.listening}
              title={dictation.listening ? "Stop voice input" : "Voice input"}
              className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
                dictation.listening ? "animate-pulse bg-accent text-accent-foreground" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <MicIcon size={18} />
            </button>
          )}
          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              title="Stop"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85"
            >
              <StopIcon size={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send message"
              title="Send"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:bg-hover disabled:text-muted disabled:opacity-100"
            >
              <ArrowUpIcon size={18} />
            </button>
          )}
          </div>
        </div>
      </div>
      {dictation.error && (
        <p role="alert" className="mt-2 px-2 text-center text-xs text-red-600">
          {dictation.error}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 px-2 text-center text-xs text-red-600">
          {error}
        </p>
      )}
      {tooLong && (
        <p className="mt-2 px-2 text-center text-xs text-amber-700">
          Attachments are about {tokens.toLocaleString()} tokens; this model reads {contextLength?.toLocaleString()} at once,
          so only the end will be seen.
        </p>
      )}
    </form>
  );
}
