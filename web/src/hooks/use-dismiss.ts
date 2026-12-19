"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Closes an open menu or popover the standard way: a press anywhere outside `ref` (the button and the menu together),
 * or Escape. It listens on the document, so it works wherever the menu is drawn: an invisible full-screen button
 * behind the menu stopped at the nearest box with a transform, and a press on the rest of the window did nothing.
 * Escape is taken in the capture phase, so it closes this first and the chat's own Escape (stopping a reply) skips it.
 */
export function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>): void {
  // The latest close, without restarting the listeners each render.
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) latest.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, ref]);
}
