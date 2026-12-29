"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { findTipAnchor, useFeatureTips, type FeatureTipsInput } from "@/hooks/use-feature-tips";

/** Gap between the control and the tip, and the tip's distance from the window edges. */
const GAP = 10;
const EDGE = 12;

interface Place {
  top: number;
  left: number;
  /** Where the arrow sits along the tip's edge (px from its left). */
  arrow: number;
  /** The tip is above its control (arrow at the bottom) or below it. */
  above: boolean;
}

/**
 * First-run feature tips (docs/product/web.md#tips): a small coachmark next to one control at a time, with
 * "Got it" and "Skip tips". It never takes focus, so typing goes on; Esc or using the control closes
 * it, and the control's accessible description reads the tip to screen readers.
 */
export function FeatureTips(props: FeatureTipsInput) {
  const { tip, dismiss, skip } = useFeatureTips(props);
  if (!tip) return null;
  return createPortal(<Coachmark key={tip.id} id={tip.id} text={tip.text} anchor={tip.anchor} onDismiss={dismiss} onSkip={skip} />, document.body);
}

function Coachmark({
  id,
  text,
  anchor: initialAnchor,
  onDismiss,
  onSkip,
}: {
  id: Parameters<typeof findTipAnchor>[0];
  text: string;
  anchor: HTMLElement;
  onDismiss: () => void;
  onSkip: () => void;
}) {
  const t = useTranslations("chat.featureTips");
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [anchor, setAnchor] = useState(initialAnchor);
  const textId = useId();

  // Follow the control as the page moves (scrolling, resizing, the composer growing).
  useLayoutEffect(() => {
    let frame = 0;
    const measure = () => {
      const el = anchor.isConnected ? anchor : findTipAnchor(id);
      const box = ref.current;
      if (el && box) {
        if (el !== anchor) setAnchor(el);
        const r = el.getBoundingClientRect();
        const w = box.offsetWidth;
        const h = box.offsetHeight;
        const above = r.top - GAP - h >= EDGE || r.bottom + GAP + h > window.innerHeight - EDGE;
        const center = r.left + r.width / 2;
        const left = Math.round(Math.min(Math.max(center - w / 2, EDGE), window.innerWidth - w - EDGE));
        const top = Math.round(above ? r.top - GAP - h : r.bottom + GAP);
        const arrow = Math.round(Math.min(Math.max(center - left, 14), w - 14));
        setPlace((p) => (p && p.top === top && p.left === left && p.arrow === arrow && p.above === above ? p : { top, left, arrow, above }));
      }
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [anchor, id]);

  // Mark the control (a soft ring) and describe it with the tip; using the control closes the tip.
  useEffect(() => {
    const before = anchor.getAttribute("aria-describedby");
    anchor.setAttribute("aria-describedby", before ? `${before} ${textId}` : textId);
    anchor.setAttribute("data-tip-active", "");
    anchor.addEventListener("click", onDismiss);
    return () => {
      if (before) anchor.setAttribute("aria-describedby", before);
      else anchor.removeAttribute("aria-describedby");
      anchor.removeAttribute("data-tip-active");
      anchor.removeEventListener("click", onDismiss);
    };
  }, [anchor, textId, onDismiss]);

  // Esc closes the tip first (before Esc stops a reply; the chat checks defaultPrevented).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onDismiss();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss]);

  // Closing from the tip's own buttons puts keyboard focus back on the control.
  const close = (fn: () => void) => () => {
    const inside = !!ref.current?.contains(document.activeElement);
    fn();
    if (inside && anchor.isConnected) anchor.focus();
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-label={t("tip")}
      aria-describedby={textId}
      style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: "hidden" }}
      className="animate-tip-in fixed z-50 w-max max-w-[min(17rem,calc(100vw-24px))] rounded-2xl bg-accent px-3.5 pt-3 pb-2.5 text-accent-foreground shadow-pop"
    >
      <span
        aria-hidden
        style={place ? { left: place.arrow - 5 } : undefined}
        className={`absolute h-2.5 w-2.5 rotate-45 bg-accent ${place?.above === false ? "-top-[5px]" : "-bottom-[5px]"}`}
      />
      <p id={textId} aria-live="polite" className="text-[13px] leading-5">
        {text}
      </p>
      <div className="mt-2 flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={close(onSkip)}
          className="rounded-full px-2.5 py-1 text-xs opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100"
        >
          {t("skipTips")}
        </button>
        <button
          type="button"
          onClick={close(onDismiss)}
          className="rounded-full bg-accent-foreground px-3 py-1 text-xs font-medium text-accent transition-opacity hover:opacity-85"
        >
          {t("gotIt")}
        </button>
      </div>
    </div>
  );
}
