/**
 * Canvas: a document or code file beside the chat. The user edits it directly and asks
 * GTR to edit all of it or just a selection; each GTR edit keeps the previous version.
 * Code blocks and replies open in it through a tiny request store (like lib/visuals/preview.ts).
 */
import { useSyncExternalStore } from "react";

import type { Canvas } from "@/types/chat";

/** Versions kept for Undo. */
export const MAX_VERSIONS = 30;
/** Characters of the canvas GTR sees in the chat (beyond this it sees the start). */
export const CONTEXT_CHARS = 24_000;
/** Characters on each side of a selection shown to GTR when it edits only the selection. */
export const SELECTION_CONTEXT = 1500;

export interface CanvasRequest {
  title: string;
  language: string;
  content: string;
}

let request: CanvasRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Asks the chat to open `doc` in its canvas (the chat view picks it up and clears it). */
export function openCanvas(doc: CanvasRequest) {
  request = doc;
  emit();
}

export function takeCanvasRequest(): CanvasRequest | null {
  const r = request;
  request = null;
  return r;
}

export function useCanvasRequest(): CanvasRequest | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => request,
    () => null,
  );
}

export const isCode = (c: Pick<Canvas, "language">) => c.language !== "markdown";

/** A title from the first heading or line of a document. */
export function canvasTitle(content: string, language: string): string {
  const line = content
    .split("\n")
    .map((l) => l.replace(/^#+\s*|^[/#*\-<!>\s]+/, "").trim())
    .find((l) => l.length > 2);
  return (line ?? (language === "markdown" ? "Document" : `${language} code`)).slice(0, 60);
}

const EXT: Record<string, string> = {
  markdown: "md",
  python: "py",
  javascript: "js",
  typescript: "ts",
  tsx: "tsx",
  jsx: "jsx",
  html: "html",
  css: "css",
  json: "json",
  bash: "sh",
  shell: "sh",
  sh: "sh",
  rust: "rs",
  go: "go",
  java: "java",
  cpp: "cpp",
  c: "c",
  csharp: "cs",
  ruby: "rb",
  php: "php",
  sql: "sql",
  yaml: "yml",
  svg: "svg",
  swift: "swift",
  kotlin: "kt",
};

export const canvasExtension = (language: string) => EXT[language.toLowerCase()] ?? (/^[a-z0-9]{1,6}$/.test(language) ? language : "txt");

/** Quick edits offered in the canvas, by kind. */
export const QUICK_EDITS: Record<"text" | "code", { label: string; instruction: string }[]> = {
  text: [
    { label: "Fix grammar", instruction: "Fix spelling, grammar and punctuation. Change nothing else." },
    { label: "Shorter", instruction: "Make it about half as long, keeping every key point." },
    { label: "Longer", instruction: "Make it longer and more detailed, in the same style." },
    { label: "Simpler", instruction: "Rewrite it in simpler, plainer language." },
  ],
  code: [
    { label: "Fix bugs", instruction: "Find and fix any bugs. Keep the behavior otherwise the same." },
    { label: "Add comments", instruction: "Add clear comments and docstrings. Do not change the code itself." },
    { label: "Add logs", instruction: "Add useful logging / print statements for debugging." },
    { label: "Clean up", instruction: "Refactor for readability (names, structure) without changing behavior." },
  ],
};

const fence = (content: string) => "`".repeat(Math.max(3, ...(content.match(/`+/g) ?? []).map((m) => m.length + 1)));

/** The model prompt for an edit: the whole canvas, or only `range` of it (marked in place). */
export function editPrompt(canvas: Pick<Canvas, "language" | "content">, instruction: string, range?: { start: number; end: number }): string {
  const kind = isCode(canvas) ? `${canvas.language} code` : "document";
  const f = fence(canvas.content);
  if (range && range.end > range.start) {
    // The selection on its own, with the text around it as context only: models follow
    // this far better than markers inside the whole document.
    const before = canvas.content.slice(Math.max(0, range.start - SELECTION_CONTEXT), range.start);
    const after = canvas.content.slice(range.end, range.end + SELECTION_CONTEXT);
    const block = (text: string) => `${f}${canvas.language}\n${text}\n${f}`;
    return [
      `You are editing part of a ${kind}. The text around it is shown for context only.`,
      "",
      "Before the selection:",
      block(before || "(nothing)"),
      "",
      "After the selection:",
      block(after || "(nothing)"),
      "",
      "The selected text:",
      block(canvas.content.slice(range.start, range.end)),
      "",
      `Instruction: ${instruction}`,
      "",
      "Rewrite only the selected text following the instruction. Reply with only the rewritten selected text, in one code block. Do not include the text before or after it.",
    ].join("\n");
  }
  return [
    `Here is a ${kind}:`,
    "",
    `${f}${canvas.language}`,
    canvas.content,
    f,
    "",
    `Edit it following this instruction: ${instruction}`,
    `Reply with only the complete revised ${kind}, in one code block, with nothing before or after it.`,
  ].join("\n");
}

/**
 * The edited text in a reply: the content of its first code block (even one still
 * streaming), else the whole reply.
 */
export function extractEdit(reply: string): string {
  const open = /(^|\n)(`{3,}|~{3,})[^\n]*\n/.exec(reply);
  let text = reply;
  if (open) {
    const body = reply.slice(open.index + open[0].length);
    const close = new RegExp(`(^|\\n)${open[2]}[ \\t]*(\\n|$)`).exec(body);
    text = close ? body.slice(0, close.index) : body.replace(/\n`{1,}$/, "");
  } else {
    text = reply.trim();
  }
  return text;
}

/**
 * The canvas after replacing `range` with `text`. When the model echoed the text around the
 * selection (or the whole document), that echo is dropped so nothing is doubled.
 */
export function applyEdit(content: string, range: { start: number; end: number }, text: string): string {
  const before = content.slice(0, range.start);
  const after = content.slice(range.end);
  let t = text;
  if (before.trim() && t.trimStart().startsWith(before.trim())) t = t.trimStart().slice(before.trim().length);
  if (after.trim() && t.trimEnd().endsWith(after.trim())) t = t.trimEnd().slice(0, -after.trim().length);
  // Keep the selection's own leading/trailing whitespace.
  const sel = content.slice(range.start, range.end);
  t = (sel.match(/^\s*/)?.[0] ?? "") + t.trim() + (sel.match(/\s*$/)?.[0] ?? "");
  return before + t + after;
}

/** `canvas` with new content, the old content kept as a version (when it changed). */
export function withVersion(canvas: Canvas, content: string): Canvas {
  if (content === canvas.content) return canvas;
  return { ...canvas, content, versions: [...canvas.versions, canvas.content].slice(-MAX_VERSIONS) };
}

/** `canvas` back one version. */
export function undo(canvas: Canvas): Canvas {
  if (!canvas.versions.length) return canvas;
  return { ...canvas, content: canvas.versions[canvas.versions.length - 1], versions: canvas.versions.slice(0, -1) };
}

/** What GTR reads about the open canvas in the chat (system prompt). */
export function canvasContext(canvas: Canvas): string {
  const f = fence(canvas.content);
  const cut = canvas.content.length > CONTEXT_CHARS;
  return [
    `The user has a canvas open beside the chat: "${canvas.title}" (${isCode(canvas) ? canvas.language : "document"}). Its current content:`,
    `${f}${canvas.language}`,
    cut ? `${canvas.content.slice(0, CONTEXT_CHARS)}\n[truncated]` : canvas.content,
    f,
    "When the user asks about it, refer to this content. They can ask for edits with the canvas's own edit box.",
  ].join("\n");
}
