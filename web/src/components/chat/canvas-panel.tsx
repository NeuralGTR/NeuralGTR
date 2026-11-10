"use client";

import { useRef, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { ArrowUpIcon, CloseIcon, DownloadIcon, StopIcon, UndoIcon } from "@/components/ui/icons";
import { QUICK_EDITS, canvasExtension, isCode, undo } from "@/lib/canvas";
import { downloadFile, fileSlug } from "@/lib/chat-export";
import { openPreview, previewLang } from "@/lib/preview";
import type { Canvas } from "@/types/chat";

import { Markdown } from "./markdown";

interface CanvasPanelProps {
  canvas: Canvas;
  busy: boolean;
  onChange: (fn: (c: Canvas | undefined) => Canvas | undefined) => void;
  onEdit: (instruction: string, range?: { start: number; end: number }) => Promise<string | null>;
  onStop: () => void;
}

const btn = "flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground disabled:opacity-40";

/**
 * Side panel with a document or code file that the user edits directly and GTR edits on
 * request: the whole canvas, or only the selected text. Every GTR edit can be undone.
 */
export function CanvasPanel({ canvas, busy, onChange, onEdit, onStop }: CanvasPanelProps) {
  const [instruction, setInstruction] = useState("");
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [rendered, setRendered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const code = isCode(canvas);
  const preview = previewLang(canvas.language, canvas.content);

  const set = (patch: Partial<Canvas>) => onChange((c) => (c ? { ...c, ...patch } : c));
  const run = async (text: string) => {
    if (!text.trim() || busy) return;
    setError(null);
    setRendered(false);
    const err = await onEdit(text, range ?? undefined);
    setError(err);
    if (!err) {
      setInstruction("");
      setRange(null);
    }
  };
  const trackSelection = () => {
    const el = editor.current;
    if (!el || busy) return;
    setRange(el.selectionEnd > el.selectionStart ? { start: el.selectionStart, end: el.selectionEnd } : null);
  };

  return (
    <aside
      aria-label="Canvas"
      className="fixed inset-0 z-40 flex flex-col bg-background md:static md:z-auto md:w-[50%] md:min-w-[380px] md:my-2.5 md:mr-2.5 md:overflow-hidden md:rounded-[28px] md:border md:border-border md:shadow-soft"
    >
      <div className="flex h-16 shrink-0 items-center gap-1 border-b border-border px-4">
        <input
          value={canvas.title}
          onChange={(e) => set({ title: e.target.value })}
          aria-label="Canvas title"
          className="min-w-0 flex-1 truncate bg-transparent text-sm font-medium outline-none"
        />
        <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs text-muted">{code ? canvas.language : "document"}</span>
        <div className="ml-1 flex items-center gap-0.5">
          {!code && (
            <button
              type="button"
              onClick={() => setRendered((r) => !r)}
              aria-pressed={rendered}
              className="rounded-full px-2.5 py-1 text-xs text-muted hover:bg-hover hover:text-foreground"
            >
              {rendered ? "Edit" : "Preview"}
            </button>
          )}
          {preview && (
            <button
              type="button"
              onClick={() => openPreview({ lang: preview, code: canvas.content })}
              className="rounded-full px-2.5 py-1 text-xs text-muted hover:bg-hover hover:text-foreground"
            >
              Run
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange((c) => (c ? undo(c) : c))}
            disabled={busy || !canvas.versions.length}
            aria-label="Undo GTR's last edit"
            title={`Undo (${canvas.versions.length} ${canvas.versions.length === 1 ? "version" : "versions"})`}
            className={btn}
          >
            <UndoIcon size={16} />
          </button>
          <CopyButton text={canvas.content} className={btn} />
          <button
            type="button"
            onClick={() =>
              downloadFile(`${fileSlug(canvas.title)}.${canvasExtension(canvas.language)}`, canvas.content, "text/plain")
            }
            aria-label="Download"
            title="Download"
            className={btn}
          >
            <DownloadIcon size={16} />
          </button>
          <button type="button" onClick={() => set({ open: false })} aria-label="Close canvas" title="Close" className={btn}>
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      {rendered && !code ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <Markdown text={canvas.content} />
        </div>
      ) : (
        <textarea
          ref={editor}
          value={canvas.content}
          onChange={(e) => set({ content: e.target.value })}
          onSelect={trackSelection}
          readOnly={busy}
          spellCheck={!code}
          aria-label="Canvas content"
          className={`min-h-0 w-full flex-1 resize-none bg-background px-6 py-4 outline-none ${
            code ? "font-mono text-[13px] leading-6" : "text-[15px] leading-7"
          } ${busy ? "opacity-80" : ""}`}
        />
      )}

      <div className="shrink-0 border-t border-border p-3">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {QUICK_EDITS[code ? "code" : "text"].map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => run(q.instruction)}
              disabled={busy || !canvas.content.trim()}
              className="rounded-full border border-border px-3 py-1 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-40"
            >
              {q.label}
            </button>
          ))}
          {range && (
            <button
              type="button"
              onClick={() => setRange(null)}
              title="Edit the whole canvas instead"
              className="ml-auto rounded-full bg-accent-soft px-3 py-1 text-xs text-accent-ink"
            >
              Selection: {range.end - range.start} characters ✕
            </button>
          )}
        </div>
        {error && <p className="mb-2 text-xs text-danger">{error}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(instruction);
          }}
          className="flex items-end gap-2 rounded-3xl border border-border py-2 pr-2 pl-4 focus-within:border-accent/50"
        >
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void run(instruction);
              }
            }}
            rows={1}
            placeholder={busy ? "GTR is editing…" : range ? "How should GTR change the selection?" : "Ask GTR to edit the canvas…"}
            aria-label="Edit instruction"
            className="max-h-32 min-h-6 flex-1 resize-none bg-transparent text-sm outline-none [field-sizing:content]"
          />
          {busy ? (
            <button type="button" onClick={onStop} aria-label="Stop editing" className="flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background">
              <StopIcon size={14} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!instruction.trim()}
              aria-label="Edit"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:bg-hover disabled:text-muted/70"
            >
              <ArrowUpIcon size={16} />
            </button>
          )}
        </form>
      </div>
    </aside>
  );
}
