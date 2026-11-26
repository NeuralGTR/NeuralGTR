"use client";

import { useEffect, useState } from "react";

import { ChatBubbleIcon, EditIcon } from "@/components/ui/icons";

/** Width of the toolbar, for keeping it inside the window (two buttons). */
const BAR_WIDTH = 300;
const GUTTER = 16;

interface Spot {
  text: string;
  top: number;
  left: number;
}

/** The selected text when it lies inside one reply (`data-reply-text`), with where the toolbar goes. */
function readSelection(): Spot | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const host = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest("[data-reply-text]");
  const reply = host(sel.anchorNode);
  if (!reply || reply !== host(sel.focusNode)) return null;
  const rects = sel.getRangeAt(0).getClientRects();
  const last = rects[rects.length - 1] ?? sel.getRangeAt(0).getBoundingClientRect();
  const first = rects[0] ?? last;
  // Below the selection's end (the phone's own copy menu sits above it); above its start when there's no room.
  const below = last.bottom + 8 + 48 < window.innerHeight;
  const top = below ? last.bottom + 8 : Math.max(GUTTER, first.top - 8 - 48);
  const width = Math.min(BAR_WIDTH, window.innerWidth - 2 * GUTTER);
  const left = Math.min(Math.max(GUTTER, (below ? last.right : first.left) - width / 2), window.innerWidth - GUTTER - width);
  return { text, top, left };
}

/**
 * Select part of a reply and this appears beside it (docs/product/web.md#ask-about-part-of-a-reply):
 * **Ask about this** quotes it into the message box, **Side question** asks about it in a panel
 * without adding to the chat.
 */
export function SelectionToolbar({ onQuote, onSide }: { onQuote: (text: string) => void; onSide: (text: string) => void }) {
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
  const pick = (fn: (text: string) => void) => () => {
    fn(spot.text);
    window.getSelection()?.removeAllRanges();
    setSpot(null);
  };
  const btn =
    "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap hover:bg-hover focus-visible:bg-hover";
  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      // Pressing a button mustn't clear the selection before its click.
      onPointerDown={(e) => e.preventDefault()}
      style={{ top: spot.top, left: spot.left, width: Math.min(BAR_WIDTH, window.innerWidth - 2 * GUTTER) }}
      className="animate-fade-up fixed z-40 flex gap-1 rounded-full border border-border bg-background p-1 shadow-pop"
    >
      <button type="button" onClick={pick(onQuote)} className={btn}>
        <EditIcon size={15} /> Ask about this
      </button>
      <button type="button" onClick={pick(onSide)} className={btn}>
        <ChatBubbleIcon size={15} /> Side question
      </button>
    </div>
  );
}
