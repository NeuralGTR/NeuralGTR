"use client";

import { useEffect, useEffectEvent, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import { useFormatter, useTranslations } from "next-intl";

import {
  ArrowUpIcon,
  BookIcon,
  BulbIcon,
  CanvasIcon,
  ClockIcon,
  CloseIcon,
  GlobeIcon,
  MicIcon,
  PaperclipIcon,
  PlusIcon,
  SearchIcon,
  StopIcon,
  WaveIcon,
} from "@/components/ui/icons";
import { useDictation } from "@/hooks/use-dictation";
import { useRecorder } from "@/hooks/use-recorder";
import {
  MAX_FOLDER_FILES,
  droppedFiles,
  errorSummary,
  estimateTokens,
  folderFiles,
  isEditable,
  messageText,
  pastedFiles,
  readAttachments,
} from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";

import { SlashMenu } from "@/components/code/slash-menu";
import { matchCommands, type SlashCommand } from "@/lib/agent/commands";
import { withQuestion } from "@/lib/chat/side-question";

import { ActionMenu } from "./action-menu";
import { AttachmentChip } from "./attachment-chip";
import { ContextMeter, type ContextInfo } from "./context-meter";

const plusBtn =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground";
/** A tool that is on: a tinted chip (icon and name; icon only on phones). Tapping it turns it off. */
const toolBtn =
  "flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent-soft px-3 text-sm font-medium text-accent-ink transition-colors @max-md:h-10 @max-md:w-10 @max-md:justify-center @max-md:px-0";

interface ComposerProps {
  /** Send with Cmd/Ctrl+Enter, Enter adding a line (Settings → Responses → Send with). */
  modEnter?: boolean;
  /** Skills to offer in the / menu (lib/tools/skill-tools.ts); none: no menu. */
  slashCommands?: SlashCommand[];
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
  /** The canvas beside the chat (docs/product/web.md, Canvas): open state, the current canvas's title if any; omitted hides it. */
  canvas?: { on: boolean; title?: string; toggle: () => void };
  /** The knowledge bases this chat searches (docs/product/web.md#knowledge-bases), by name; omitted hides it. */
  knowledge?: { names: string[]; open: () => void };
  /** The model can read images. */
  vision?: boolean;
  /** The model can watch videos (docs/product/web.md#video). */
  video?: boolean;
  /**
   * A reply is being written (yours, or someone else's in a shared chat): messages sent now
   * wait in the queue and go out one by one when it ends.
   */
  busy?: boolean;
  /** Messages waiting to be sent, oldest first. */
  queue?: QueuedItem[];
  /** Stops the reply being written and sends this queued message next. */
  onSendNow?: (id: string) => void;
  /** Takes a message out of the queue (its text goes back into the box). */
  onUnqueue?: (id: string) => void;
  /** The model menu, at the right of the toolbar. */
  modelPicker?: ReactNode;
  /** The chat's context use and model details, for the context meter beside the model menu. */
  context?: ContextInfo;
  /** Text to add to the box (a Code comment or side question, docs/product/code.md#commenting-on-code); a new key adds it again. */
  insert?: { key: number; text: string };
}

export interface QueuedItem {
  id: string;
  text: string;
  attachments: Attachment[];
}

export function Composer({
  disabled,
  isStreaming,
  contextLength,
  context,
  onSend,
  onStop,
  onVoiceMode,
  placeholder,
  autoFocus = false,
  focusKey,
  webSearch,
  research,
  think,
  canvas,
  knowledge,
  vision = false,
  video = false,
  busy = isStreaming,
  queue = [],
  onSendNow,
  onUnqueue,
  modelPicker,
  slashCommands,
  modEnter = false,
  insert,
}: ComposerProps) {
  const t = useTranslations("composer");
  const format = useFormatter();
  const [text, setText] = useState("");
  // The / menu (skills, docs/product/web.md#skills): open while the box holds just "/name", until Escape.
  const [slashActive, setSlashActive] = useState(0);
  const [slashClosed, setSlashClosed] = useState<string | null>(null);
  const slashItems = slashCommands && text !== slashClosed ? matchCommands(text, slashCommands) : [];
  const pickSlash = (c: SlashCommand) => {
    setText(`/${c.name} `);
    setSlashActive(0);
    textRef.current?.focus();
  };
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Voice typing appends to whatever was in the box when the mic was turned on.
  const dictationBase = useRef("");
  // Whisper (the local server, or in this browser where the browser's recognizer can't work: the desktop app);
  // else the browser's recognizer, until its speech service turns out unreachable (lib/voice/transcribe.ts).
  const recorder = useRecorder((spoken) => setText((t) => (t.trim() ? `${t.trimEnd()} ${spoken}` : spoken)));
  const dictation = useDictation((finalText, interim) => {
    const base = dictationBase.current;
    const spoken = (finalText + interim).trim();
    setText(base && spoken ? `${base} ${spoken}` : base + spoken);
  }, recorder.recheck);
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

  // A quote goes under whatever is already typed (set while rendering, the way React adjusts state to a prop),
  // and the cursor lands after it, ready for the question.
  const [insertSeen, setInsertSeen] = useState(insert?.key);
  if (insert && insert.key !== insertSeen) {
    setInsertSeen(insert.key);
    if (insert.text) setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${insert.text}` : insert.text));
  }
  useEffect(() => {
    const box = textRef.current;
    if (insertSeen === undefined || !box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [insertSeen]);

  // Sending while GTR replies is allowed: the message waits in the queue (use-chat.ts).
  const canSend = !disabled && reading === 0 && !recorder.transcribing && (!!text.trim() || attachments.length > 0);
  const tools = [
    ...(webSearch ? [{ label: t("tools.search"), hint: t("tools.searchHint"), icon: GlobeIcon, onSelect: webSearch.toggle, on: webSearch.on }] : []),
    ...(research ? [{ label: t("tools.research"), hint: t("tools.researchHint"), icon: SearchIcon, onSelect: research.toggle, on: research.on }] : []),
    ...(think ? [{ label: t("tools.think"), hint: t("tools.thinkHint"), icon: BulbIcon, onSelect: think.toggle, on: think.on }] : []),
    ...(canvas
      ? [{ label: t("tools.canvas"), hint: canvas.title ?? t("tools.canvasHint"), icon: CanvasIcon, onSelect: canvas.toggle, on: canvas.on }]
      : []),
    ...(knowledge ? [{ label: t("tools.knowledge"), hint: knowledge.names.length ? format.list(knowledge.names, "unit") : t("tools.knowledgeHint"), icon: BookIcon, onSelect: knowledge.open }] : []),
  ];
  const attachFiles = {
    label: t("attach.label"),
    hint: t("attach.hint", { media: vision && video ? "imagesVideos" : vision ? "images" : video ? "videos" : "none" }),
    icon: PaperclipIcon,
    onSelect: () => fileInput.current?.click(),
    disabled,
  };
  const tokens = estimateTokens(messageText({ content: text, attachments }));
  const tooLong = !!contextLength && attachments.length > 0 && tokens > contextLength;

  const addFiles = async (files: Iterable<File>) => {
    setError(null);
    // Zip archives are opened and their files attached; many files are read a few at a time.
    setReading((n) => n + 1);
    const errors = await readAttachments(files, {
      images: vision,
      video,
      onStart: (count) => setReading((n) => n + count - 1),
      onRead: (a) => setAttachments((list) => [...list, a]),
      onDone: () => setReading((n) => n - 1),
    });
    setError(errorSummary(errors));
  };

  /** A picked folder: reads its text, code and PDF files (skipping dependency and build folders). */
  const addFolder = async (all: File[]) => {
    const files = folderFiles(all);
    if (!files.length) return setError(t("attach.emptyFolder"));
    await addFiles(files);
    if (files.length === MAX_FOLDER_FILES) setError(t("attach.folderCapped", { count: MAX_FOLDER_FILES }));
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSend) return;
    // Drop any words still in flight, so they can't land in the cleared box.
    if (dictation.listening) dictation.cancel();
    if (recorder.recording) recorder.cancel();
    onSend(withQuestion(text), attachments);
    setText("");
    setAttachments([]);
    setError(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashItems.length) {
      const i = Math.min(slashActive, slashItems.length - 1);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setSlashActive((i + (e.key === "ArrowDown" ? 1 : slashItems.length - 1)) % slashItems.length);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashClosed(text);
        return;
      }
      if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        pickSlash(slashItems[i]);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (!modEnter || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pastedFiles(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  };

  // Files pasted anywhere on the page (not into another field) are attached too, so the
  // message box needn't have focus first.
  const onPagePaste = useEffectEvent((e: globalThis.ClipboardEvent) => {
    if (e.defaultPrevented || isEditable(e.target)) return;
    const files = pastedFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
    textRef.current?.focus();
  });
  useEffect(() => {
    if (disabled) return;
    document.addEventListener("paste", onPagePaste);
    return () => document.removeEventListener("paste", onPagePaste);
  }, [disabled]);

  /** Dropped files: a dropped folder is read like a picked one; plain files go straight in. */
  const addDropped = (data: DataTransfer) => {
    const entries = Array.from(data.items, (i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
    if (entries.some((x) => x.isDirectory)) void droppedFiles(entries).then(addFolder);
    else void addFiles(Array.from(data.files));
  };

  const onDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragging(false);
    addDropped(e.dataTransfer);
  };

  // Files dragged anywhere on the page are attached too (the box shows "Drop files to attach"),
  // instead of the browser opening the file. Drops on the box itself are handled above.
  const hasFiles = (e: globalThis.DragEvent) => !!e.dataTransfer?.types.includes("Files");
  const onPageDrag = useEffectEvent((e: globalThis.DragEvent) => {
    if (e.type === "dragleave") {
      // Only when the drag leaves the window, not when it moves between elements.
      if (!e.relatedTarget) setDragging(false);
      return;
    }
    if (!hasFiles(e) || e.defaultPrevented) return;
    e.preventDefault();
    if (e.type === "dragover") {
      e.dataTransfer!.dropEffect = "copy";
      setDragging(true);
    } else {
      setDragging(false);
      addDropped(e.dataTransfer!);
      textRef.current?.focus();
    }
  });
  useEffect(() => {
    if (disabled) return;
    const types = ["dragover", "dragleave", "drop"] as const;
    for (const t of types) document.addEventListener(t, onPageDrag);
    return () => {
      for (const t of types) document.removeEventListener(t, onPageDrag);
    };
  }, [disabled]);

  return (
    <form
      onSubmit={submit}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDrop={onDrop}
      className="@container relative w-full"
    >
      <SlashMenu items={slashItems} active={Math.min(slashActive, Math.max(0, slashItems.length - 1))} onPick={pickSlash} onHover={setSlashActive} />
      {queue.length > 0 && (
        <ul aria-label={t("queue.label")} className="mb-2 flex flex-col gap-1.5">
          {queue.map((q, i) => (
            <li key={q.id} className="flex items-center gap-2 rounded-2xl border border-border bg-background px-3 py-2 text-sm">
              <ClockIcon size={15} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate" title={q.text}>
                {q.text || format.list(q.attachments.map((a) => a.name), "unit")}
                {q.text && q.attachments.length > 0 && <span className="text-muted"> · {t("queue.files", { count: q.attachments.length })}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted max-sm:hidden">{i === 0 ? t("queue.next") : t("queue.position", { position: i + 1 })}</span>
              {onSendNow && (
                <button
                  type="button"
                  onClick={() => onSendNow(q.id)}
                  title={t("queue.sendNowTitle", { streaming: String(isStreaming) })}
                  className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs font-medium hover:bg-hover"
                >
                  {t("queue.sendNow")}
                </button>
              )}
              {onUnqueue && (
                <button
                  type="button"
                  onClick={() => {
                    onUnqueue(q.id);
                    // Back into the box to edit, unless something is being written there.
                    if (!text.trim()) {
                      setText(q.text);
                      setAttachments(q.attachments);
                    }
                  }}
                  aria-label={t("queue.remove")}
                  title={t("queue.removeTitle")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
                >
                  <CloseIcon size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div
        className={`rounded-[28px] border bg-background shadow-soft ${
          dragging ? "border-dashed border-foreground" : "border-border"
        }`}
      >
        {(attachments.length > 0 || reading > 0) && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {attachments.map((a) => (
              <AttachmentChip key={a.id} attachment={a} onRemove={() => setAttachments((l) => l.filter((x) => x.id !== a.id))} />
            ))}
            {reading > 0 && (
              <span className="flex items-center gap-2 rounded-2xl border border-border px-3 py-2 text-xs text-muted">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent" />
                {t("attach.reading")}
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
            setSlashActive(0);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          aria-controls={slashItems.length ? "slash-menu" : undefined}
          aria-autocomplete={slashCommands ? "list" : undefined}
          aria-activedescendant={slashItems.length ? `slash-${slashItems[Math.min(slashActive, slashItems.length - 1)].name}` : undefined}
          rows={1}
          autoFocus={autoFocus}
          placeholder={
            dragging
              ? t("placeholder.dropping")
              : micOn
                ? t("placeholder.listening")
                : recorder.transcribing
                  ? t("placeholder.transcribing")
                  : busy
                    ? t("placeholder.busy")
                    : (placeholder ?? t("placeholder.default"))
          }
          aria-label={t("message")}
          data-composer
          className="field-sizing-content block max-h-60 min-h-14 w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[16px] leading-6 outline-none placeholder:text-muted"
        />
        {/* The toolbar never spills out of the box: the left tools shrink to icons first (labels show
            only on wide composers, or while a tool is on), and the right side keeps its size. */}
        <div className="flex items-center justify-between gap-2 px-3 pb-3 @max-md:gap-1 @max-md:px-2.5 @max-md:pb-2.5">
          <div className="flex min-w-0 items-center gap-1 overflow-hidden @max-md:shrink-0">
          {/* One "+" for attaching (files or a folder). On phones it also holds the tools, which
              show as small chips while on (docs/product/web.md#phones). */}
          <ActionMenu
            label={t("attach.menu")}
            title={t("attach.menuTitle", { images: String(vision) })}
            tip="attach"
            direction="up"
            align="left"
            className="@max-md:hidden"
            buttonClassName={plusBtn}
            items={[{ ...attachFiles, hint: t("attach.dragFolder") }, ...tools]}
          >
            <PlusIcon size={20} />
          </ActionMenu>
          <ActionMenu
            label={t("attach.menu")}
            direction="up"
            align="left"
            className="hidden @max-md:block"
            buttonClassName={`${plusBtn} h-10 w-10`}
            items={[attachFiles, ...tools]}
          >
            <PlusIcon size={21} />
          </ActionMenu>
          {webSearch?.on && (
            <button
              type="button"
              onClick={webSearch.toggle}
              aria-pressed={webSearch.on}
              aria-label={t("tools.search")}
              data-tip="search"
              title={t("chips.searchTitle", { on: String(webSearch.on) })}
              className={toolBtn}
            >
              <GlobeIcon size={17} />
              <span className="@max-md:hidden">{t("chips.search")}</span>
            </button>
          )}
          {research?.on && (
            <button
              type="button"
              onClick={research.toggle}
              aria-pressed={research.on}
              aria-label={t("tools.research")}
              title={t("chips.researchTitle", { on: String(research.on) })}
              className={toolBtn}
            >
              <SearchIcon size={16} />
              <span className="@max-md:hidden">{t("chips.research")}</span>
            </button>
          )}
          {think?.on && (
            <button
              type="button"
              onClick={think.toggle}
              aria-pressed={think.on}
              aria-label={t("chips.thinkLabel")}
              data-tip="think"
              title={t("chips.thinkTitle", { on: String(think.on) })}
              className={toolBtn}
            >
              <BulbIcon size={17} />
              <span className="@max-md:hidden">{t("chips.think")}</span>
            </button>
          )}
          {!!knowledge?.names.length && (
            <button type="button" onClick={knowledge.open} aria-label={t("chips.knowledgeLabel", { names: format.list(knowledge.names, "unit") })} title={format.list(knowledge.names, "unit")} className={`${toolBtn} min-w-0`}>
              <BookIcon size={17} className="shrink-0" />
              <span className="max-w-40 truncate @max-md:hidden">{knowledge.names.length === 1 ? knowledge.names[0] : t("chips.knowledge", { count: knowledge.names.length })}</span>
            </button>
          )}
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept="image/*,video/*,.zip,application/zip,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {/* On phones the model picker is the header's title (docs/product/web.md#phones); the ring stays here. */}
          {(context || modelPicker) && (
            <div className="ml-auto flex min-w-0 items-center gap-1">
              {context && <ContextMeter info={context} draft={tokens} />}
              {modelPicker}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
          {(recorder.available || dictation.supported) && (
            <button
              type="button"
              onClick={toggleMic}
              disabled={disabled || recorder.transcribing}
              aria-label={micOn ? t("voice.stop") : t("voice.input")}
              data-tip="mic"
              aria-pressed={micOn}
              title={micOn ? t("voice.stop") : t("voice.inputTitle", { engine: recorder.engine ?? "browser" })}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 @max-md:h-10 @max-md:w-10 ${
                micOn ? "animate-pulse bg-accent-soft text-accent-ink" : "text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              <MicIcon size={18} />
            </button>
          )}
          {onVoiceMode && !busy && !canSend && (
            <button
              type="button"
              onClick={onVoiceMode}
              disabled={disabled}
              aria-label={t("voice.mode")}
              title={t("voice.modeTitle")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-foreground transition-colors @max-md:h-10 @max-md:w-10 hover:bg-accent-soft hover:text-accent-ink disabled:opacity-40"
            >
              <WaveIcon size={18} />
            </button>
          )}
          {busy && canSend && (
            <button
              type="submit"
              aria-label={t("queue.queueLabel")}
              title={t("queue.queueTitle")}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85"
            >
              <ClockIcon size={15} />
              <span className="@max-md:hidden">{t("queue.queue")}</span>
            </button>
          )}
          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label={t("stop")}
              title={t("stopTitle")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background @max-md:h-10 @max-md:w-10 transition-opacity hover:opacity-85"
            >
              <StopIcon size={16} />
            </button>
          ) : (
            !(busy && canSend) && (
              <button
                type="submit"
                disabled={!canSend}
                aria-label={t("send")}
                title={t("sendTitle")}
                // On phones an empty box shows voice mode in this spot instead of a greyed-out send.
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground transition-opacity @max-md:h-10 @max-md:w-10 hover:opacity-85 disabled:bg-hover disabled:text-muted/70 disabled:opacity-100 ${
                  onVoiceMode && !busy && !canSend ? "@max-md:hidden" : ""
                }`}
              >
                <ArrowUpIcon size={18} />
              </button>
            )
          )}
          </div>
        </div>
      </div>
      {(recorder.error || (!recorder.recording && dictation.error)) && (
        <p role="alert" className="mt-2 px-2 text-xs text-danger">
          {recorder.error || dictation.error}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 px-2 text-xs text-danger">
          {error}
        </p>
      )}
      {tooLong && (
        <p className="mt-2 px-2 text-center text-xs text-muted">
          {t("tooLong", { tokens, context: contextLength ?? 0 })}
        </p>
      )}
    </form>
  );
}
