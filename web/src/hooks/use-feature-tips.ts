"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { TIP_IDS, TIP_PACE, pickTip, tipText, type TipContext, type TipId } from "@/lib/feature-tips";

/** How often the page is checked for which tip controls are on screen. */
const POLL_MS = 1000;

export interface FeatureTipsInput {
  enabled: boolean;
  seen: readonly string[];
  /** A tip was closed ("Got it", Esc, or using its control): never show it again. */
  onSeen: (id: TipId) => void;
  /** "Skip tips": turn all tips off. */
  onSkip: () => void;
  replies: number;
  chats: number;
  vision: boolean;
  streaming: boolean;
  /** Something full-screen is up (voice mode): no tips. */
  paused?: boolean;
}

export interface ShownTip {
  id: TipId;
  text: string;
  anchor: HTMLElement;
}

/** The element a tip points at: the last visible `[data-tip=id]` (a `display: contents` wrapper points at its child). */
export function findTipAnchor(id: TipId): HTMLElement | null {
  const marked = document.querySelectorAll<HTMLElement>(`[data-tip="${id}"]`);
  for (let i = marked.length - 1; i >= 0; i--) {
    let el: Element | null = marked[i];
    if (getComputedStyle(el).display === "contents") el = el.firstElementChild;
    if (el instanceof HTMLElement && onScreen(el)) return el;
  }
  return null;
}

function onScreen(el: HTMLElement): boolean {
  if (el.closest("[inert], [aria-hidden='true']")) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

/** Tip ids whose control is on screen; none while a dialog is open. */
function availableTips(): TipId[] {
  if (document.querySelector("dialog[open]")) return [];
  return TIP_IDS.filter((id) => findTipAnchor(id));
}

/**
 * Picks and shows first-run tips (lib/feature-tips.ts): watches the page for the tips' controls and
 * the first focus of the message box, waits a moment once a tip is relevant, and paces them
 * (one at a time, a quiet spell between, a few per visit).
 */
export function useFeatureTips(input: FeatureTipsInput) {
  const { enabled, seen, onSeen, onSkip, replies, chats, vision, streaming, paused = false } = input;
  const [composerFocused, setComposerFocused] = useState(() => !!document.activeElement?.closest("[data-composer]"));
  // Sorted ids joined, so an unchanged page doesn't re-render.
  const [availableKey, setAvailableKey] = useState("");
  const [shown, setShown] = useState<ShownTip | null>(null);
  const [shownCount, setShownCount] = useState(0);
  // When the last tip closed, and the time the pick was last made against (both ms).
  const [clock, setClock] = useState<{ closedAt: number | null; now: number }>({ closedAt: null, now: 0 });
  const active = enabled && !paused;

  useEffect(() => {
    if (!active || composerFocused) return;
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-composer]")) setComposerFocused(true);
    };
    // The box may have taken focus on load, before this listener.
    const first = window.setTimeout(() => {
      if (document.activeElement?.closest("[data-composer]")) setComposerFocused(true);
    });
    document.addEventListener("focusin", onFocus);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("focusin", onFocus);
    };
  }, [active, composerFocused]);

  useEffect(() => {
    if (!active) return;
    const check = () => {
      const ids = availableTips();
      setAvailableKey(ids.join(","));
      // A shown tip goes away (without counting as seen) when its control leaves the screen.
      setShown((s) => (s && !ids.includes(s.id) ? null : s));
    };
    const first = window.setTimeout(check);
    const t = window.setInterval(check, POLL_MS);
    window.addEventListener("resize", check);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
      window.removeEventListener("resize", check);
    };
  }, [active]);

  // Re-check once the quiet spell after a closed tip is over.
  useEffect(() => {
    if (clock.closedAt === null) return;
    const t = window.setTimeout(() => setClock((c) => ({ ...c, now: Date.now() })), TIP_PACE.cooldownMs + 50);
    return () => window.clearTimeout(t);
  }, [clock.closedAt]);

  const candidate = useMemo(() => {
    const ctx: TipContext = {
      composerFocused,
      replies,
      chats,
      vision,
      streaming,
      available: new Set(active && availableKey ? (availableKey.split(",") as TipId[]) : []),
    };
    const tip = pickTip(enabled, seen, ctx, { shown: shownCount, lastClosedAt: clock.closedAt, now: clock.now });
    return tip ? { id: tip.id, text: tipText(tip.id, ctx) } : null;
  }, [enabled, active, seen, composerFocused, replies, chats, vision, streaming, availableKey, shownCount, clock]);

  // Show the candidate after a short pause, so it never lands mid-click.
  const candidateId = candidate?.id;
  const candidateText = candidate?.text;
  useEffect(() => {
    if (shown || !candidateId || !candidateText) return;
    const t = window.setTimeout(() => {
      const anchor = findTipAnchor(candidateId);
      if (!anchor) return;
      setShownCount((n) => n + 1);
      setShown({ id: candidateId, text: candidateText, anchor });
    }, TIP_PACE.delayMs);
    return () => window.clearTimeout(t);
  }, [candidateId, candidateText, shown]);

  const dismiss = useCallback(() => {
    if (!shown) return;
    onSeen(shown.id);
    setShown(null);
    const now = Date.now();
    setClock({ closedAt: now, now });
  }, [shown, onSeen]);

  const skip = useCallback(() => {
    setShown(null);
    onSkip();
  }, [onSkip]);

  return { tip: active ? shown : null, dismiss, skip };
}
