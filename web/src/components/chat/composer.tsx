"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";

import { ArrowUpIcon, BulbIcon, FolderIcon, GlobeIcon, MicIcon, PlusIcon, SearchIcon, StopIcon, WaveIcon } from "@/components/ui/icons";
import { useDictation } from "@/hooks/use-dictation";
import { useRecorder } from "@/hooks/use-recorder";
import { MAX_FOLDER_FILES, estimateTokens, folderFiles, messageText, readAttachment } from "@/lib/attachments";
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
  /** Starts hands-free voice mode; omitted hides the button. */
  onVoiceMode?: () => void;
  /** Web search toggle; omitted hides the button. */
  webSearch?: { on: boolean; toggle: () => void };
  /** Deep research toggle; omitted hides the button. */
  research?: { on: boolean; toggle: () => void };
  /** Think (reasoning) toggle; omitted hides the button. */
  think?: { on: boolean; toggle: () => void };
  /** The model can read images. */
  vision?: boolean;
}

export function Composer({
  disabled,
  isStreaming,
  contextLength,
  onSend,
  onStop,
  onVoiceMode,
  placeholder = "Message GTR",
  autoFocus = false,
  focusKey,
  webSearch,
  research,
  think,
  vision = false,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Voice typing appends to whatever was in the box when the mic was turned on.
  const dictationBase = useRef("");
  const dictation = useDictation((finalText, interim) => {
    const base = dictationBase.current;
    const spoken = (finalText + interim).trim();
    setText(base && spoken ? `${base} ${spoken}` : base + spoken);
  });
  // Local Whisper (nothing leaves this machine) when its server runs; else the browser's recognizer.
  const recorder = useRecorder((spoken) => setText((t) => (t.trim() ? `${t.trimEnd()} ${spoken}` : spoken)));
  const micOn = recorder.available ? recorder.recording : dictation.listening;
  const toggleMic = () => {
    if (recorder.available) return recorder.recording ? recorder.stop() : void recorder.start();
    if (dictation.listening) return dictation.stop();
    dictationBase.current = text.trimEnd();
    dictation.start();
  };

  useEffect(() => {
    // Skip on touch screens, where focusing pops up the keyboard.
    if (window.matchMedia("(pointer: fine)").matches) textRef.current?.focus();
  }, [focusKey]);

  const canSend = !disabled && !isStreaming && reading === 0 && !recorder.transcribing && (!!text.trim() || attachments.length > 0);
  const tokens = estimateTokens(messageText({ content: text, attachments }));
  const tooLong = !!contextLength && attachments.length > 0 && tokens > contextLength;

  const addFiles = async (files: Iterable<File>) => {
    setError(null);
    for (const file of files) {
      setReading((n) => n + 1);
      try {
        const a = await readAttachment(file, { images: vision });
        setAttachments((list) => [...list, a]);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setReading((n) => n - 1);
      }
    }
  };

  /** A picked folder: reads its text, code and PDF files (skipping dependency and build folders). */
  const addFolder = async (all: File[]) => {
    const files = folderFiles(all);
    if (!files.length) return setError("No text, code or PDF files in that folder.");
    await addFiles(files);
    if (files.length === MAX_FOLDER_FILES) setError(`Read the first ${MAX_FOLDER_FILES} files of the folder.`);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSend) return;
    // Drop any words still in flight, so they can't land in the cleared box.
    if (dictation.listening) dictation.cancel();
    if (recorder.recording) recorder.cancel();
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
      className="@container w-full"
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
          placeholder={
            dragging ? "Drop files to attach" : micOn ? "Listening…" : recorder.transcribing ? "Transcribing…" : placeholder
          }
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
            title={vision ? "Attach images, text, code or PDF files" : "Attach text, code or PDF files"}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40"
          >
            <PlusIcon size={20} />
          </button>
          <button
            type="button"
            onClick={() => folderInput.current?.click()}
            disabled={disabled}
            aria-label="Attach a folder"
            title="Attach a folder (its text, code and PDF files)"
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40 max-sm:hidden"
          >
            <FolderIcon size={18} />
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
              <span className={webSearch.on ? "" : "@max-lg:hidden"}>Search</span>
            </button>
          )}
          {research && (
            <button
              type="button"
              onClick={research.toggle}
              aria-pressed={research.on}
              aria-label="Deep research"
              title={research.on ? "Deep research is on (several searches, a long cited report)" : "Deep research: several searches and a long, cited report"}
              className={`flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors ${
                research.on ? "border border-border bg-hover text-foreground" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <SearchIcon size={17} />
              <span className={research.on ? "" : "@max-lg:hidden"}>Research</span>
            </button>
          )}
          {think && (
            <button
              type="button"
              onClick={think.toggle}
              aria-pressed={think.on}
              aria-label="Think before answering"
              title={think.on ? "Thinking before answering (slower, better for hard questions)" : "Think before answering"}
              className={`flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors ${
                think.on ? "border border-border bg-hover text-foreground" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <BulbIcon size={18} />
              <span className={think.on ? "" : "@max-lg:hidden"}>Think</span>
            </button>
          )}
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept="image/*,.pdf,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <input
            ref={(el) => {
              folderInput.current = el;
              // Folder picking is not in React's input props.
              el?.setAttribute("webkitdirectory", "");
            }}
            type="file"
            hidden
            onChange={(e) => {
              void addFolder(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div className="flex items-center gap-1.5">
          {(recorder.available || dictation.supported) && (
            <button
              type="button"
              onClick={toggleMic}
              disabled={disabled || recorder.transcribing}
              aria-label={micOn ? "Stop voice input" : "Voice input"}
              aria-pressed={micOn}
              title={micOn ? "Stop voice input" : recorder.available ? "Voice input (local Whisper)" : "Voice input"}
              className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
                micOn ? "animate-pulse bg-accent text-accent-foreground" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <MicIcon size={18} />
            </button>
          )}
          {onVoiceMode && !isStreaming && !canSend && (
            <button
              type="button"
              onClick={onVoiceMode}
              disabled={disabled}
              aria-label="Voice mode"
              title="Voice mode: talk with GTR hands-free"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:opacity-40"
            >
              <WaveIcon size={18} />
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
      {(recorder.error || dictation.error) && (
        <p role="alert" className="mt-2 px-2 text-center text-xs text-red-600">
          {recorder.error || dictation.error}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 px-2 text-center text-xs text-red-600">
          {error}
        </p>
      )}
      {tooLong && (
        <p className="mt-2 px-2 text-center text-xs text-muted">
          Attachments are about {tokens.toLocaleString()} tokens, more than this model reads at once (
          {contextLength?.toLocaleString()}), so GTR reads the parts that match each question.
        </p>
      )}
    </form>
  );
}
