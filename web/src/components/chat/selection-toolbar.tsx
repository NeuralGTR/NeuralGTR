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
  /** Selected code in a diff (`data-code-path`, lines marked `data-line`): the file and line numbers. */
  code?: CodeSpot;
  top: number;
  left: number;
}

/**
 * The selected text when it lies inside one reply (`data-reply-text`) or one file's code (`data-code-path`, when
 * `code` is on), with where the toolbar goes.
 */
function readSelection(code: boolean): Spot | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const el = (n: Node | null) => (n instanceof Element ? n : n?.parentElement);
  const inFile = code ? el(sel.anchorNode)?.closest("[data-code-path]") : null;
  let spot: CodeSpot | undefined;
  if (inFile) {
    if (inFile !== el(sel.focusNode)?.closest("[data-code-path]")) return null;
    const line = (n: Node | null) => Number(el(n)?.closest("[data-line]")?.getAttribute("data-line"));
    spot = { path: inFile.getAttribute("data-code-path") ?? "", lines: [line(sel.anchorNode), line(sel.focusNode)] };
  } else {
    const host = (n: Node | null) => el(n)?.closest("[data-reply-text]");
    const reply = host(sel.anchorNode);
    if (!reply || reply !== host(sel.focusNode)) return null;
  }
  const rects = sel.getRangeAt(0).getClientRects();
  const last = rects[rects.length - 1] ?? sel.getRangeAt(0).getBoundingClientRect();
  const first = rects[0] ?? last;
  // Below the selection's end (the phone's own copy menu sits above it); above its start when there's no room.
  const below = last.bottom + 8 + 48 < window.innerHeight;
  const top = below ? last.bottom + 8 : Math.max(GUTTER, first.top - 8 - 48);
  const width = Math.min(BAR_WIDTH, window.innerWidth - 2 * GUTTER);
  const left = Math.min(Math.max(GUTTER, (below ? last.right : first.left) - width / 2), window.innerWidth - GUTTER - width);
  return { text: spot ? sel.toString() : text, code: spot, top, left };
}

/**
 * Select part of a reply and this appears beside it (docs/product/web.md#ask-about-part-of-a-reply):
 * **Ask about this** quotes it into the message box, **Side question** asks about it in a panel
 * without adding to the chat. With `onComment` (Code, docs/product/desktop.md#commenting-on-code), selected lines
 * of a diff get **Comment**, which puts the file, lines and code into the message box.
 */
export function SelectionToolbar({
  onQuote,
  onSide,
  onComment,
}: {
  onQuote: (text: string) => void;
  onSide: (text: string) => void;
  onComment?: (spot: CodeSpot, code: string) => void;
}) {
  const t = useTranslations("chat.selectionToolbar");
  const [spot, setSpot] = useState<Spot | null>(null);
  const code = !!onComment;

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSpot(readSelection(code)));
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
  }, [code]);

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
      {at && onComment ? (
        <button type="button" onClick={pick(() => onComment(at, spot.text))} className={btn}>
          <EditIcon size={15} /> {t("comment")}
        </button>
      ) : (
        <button type="button" onClick={pick(() => onQuote(spot.text))} className={btn}>
          <EditIcon size={15} /> {t("askAboutThis")}
        </button>
      )}
      <button type="button" onClick={pick(() => onSide(at ? codeReference(at, spot.text) : spot.text))} className={btn}>
        <ChatBubbleIcon size={15} /> {t("sideQuestion")}
      </button>
    </div>
  );
}
