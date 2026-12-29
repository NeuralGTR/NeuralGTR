"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { ChatBubbleIcon, EditIcon } from "@/components/ui/icons";
import { codeReference, type CodeSpot } from "@/lib/agent/code-comment";

/** Width of the toolbar, for keeping it inside the window (two buttons). */
const BAR_WIDTH = 300;
const GUTTER = 16;

interface Spot {
  text: string;
  /** The file and line numbers of the selected code. */
  code: CodeSpot;
  top: number;
  left: number;
}

/** The selected code when it lies inside one file's diff (`data-code-path`, lines marked `data-line`), with where the toolbar goes. */
function readSelection(): Spot | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return null;
  const el = (n: Node | null) => (n instanceof Element ? n : n?.parentElement);
  const inFile = el(sel.anchorNode)?.closest("[data-code-path]");
  if (!inFile || inFile !== el(sel.focusNode)?.closest("[data-code-path]")) return null;
  // Every line it touches, not only its two ends: a removed line there has no number.
  const lines = [...inFile.querySelectorAll("[data-line]")].filter((l) => sel.containsNode(l, true)).map((l) => Number(l.getAttribute("data-line")));
  const code: CodeSpot = { path: inFile.getAttribute("data-code-path") ?? "", lines };
  const rects = sel.getRangeAt(0).getClientRects();
  const last = rects[rects.length - 1] ?? sel.getRangeAt(0).getBoundingClientRect();
  const first = rects[0] ?? last;
  // Below the selection's end (the phone's own copy menu sits above it); above its start when there's no room.
  const below = last.bottom + 8 + 48 < window.innerHeight;
  const top = below ? last.bottom + 8 : Math.max(GUTTER, first.top - 8 - 48);
  const width = Math.min(BAR_WIDTH, window.innerWidth - 2 * GUTTER);
  const left = Math.min(Math.max(GUTTER, (below ? last.right : first.left) - width / 2), window.innerWidth - GUTTER - width);
  return { text: sel.toString(), code, top, left };
}

/**
 * Select lines of a diff in Code and this appears beside them (docs/product/code.md#commenting-on-code): **Comment**
 * puts the file, lines and code into the message box, **Side question** asks about them in a panel without adding to
 * the session. Selecting other text (a reply) shows nothing: the owner found a toolbar there got in the way of
 * selecting and copying (2026-12-19).
 */
export function SelectionToolbar({ onSide, onComment }: { onSide: (text: string) => void; onComment: (spot: CodeSpot, code: string) => void }) {
  const t = useTranslations("chat.selectionToolbar");
  const [spot, setSpot] = useState<Spot | null>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSpot(readSelection()));
    };
    document.addEventListener("selectionchange", update);
    // The bar is placed in the window, so a scroll moves it with the text.
    window.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
    };
  }, []);

  if (!spot) return null;
  const pick = (fn: () => void) => () => {
    fn();
    window.getSelection()?.removeAllRanges();
    setSpot(null);
  };
  const at = spot.code;
  const btn =
    "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap hover:bg-hover focus-visible:bg-hover";
  return (
    <div
      role="toolbar"
      aria-label={t("selectedText")}
      // Pressing a button mustn't clear the selection before its click.
      onPointerDown={(e) => e.preventDefault()}
      style={{ top: spot.top, left: spot.left, width: Math.min(BAR_WIDTH, window.innerWidth - 2 * GUTTER) }}
      className="animate-fade-up fixed z-40 flex gap-1 rounded-full border border-border bg-background p-1 shadow-pop"
    >
      <button type="button" onClick={pick(() => onComment(at, spot.text))} className={btn}>
        <EditIcon size={15} /> {t("comment")}
      </button>
      <button type="button" onClick={pick(() => onSide(codeReference(at, spot.text)))} className={btn}>
        <ChatBubbleIcon size={15} /> {t("sideQuestion")}
      </button>
    </div>
  );
}
