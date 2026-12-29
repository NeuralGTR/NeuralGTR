"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

import { mentionParts } from "@/lib/chat/image-mentions";

/** A picture's `@name` in a message you sent. */
export const mentionChip = "rounded-md bg-accent/15 text-accent-ink [box-decoration-break:clone] [-webkit-box-decoration-break:clone]";

/** Text with the attached pictures' `@name`s drawn as chips. */
export function MentionText({ text, names }: { text: string; names: readonly string[] }) {
  if (!names.length) return text;
  return mentionParts(text, names).map((p, i) =>
    p.name ? (
      <span key={i} className={mentionChip}>
        {p.text}
      </span>
    ) : (
      p.text
    ),
  );
}

/**
 * The chips behind a message box: a textarea can't hold any, so the same text is laid out under it, invisible, with a
 * background where a picture is named. `className` repeats the box's own padding and type, or the two drift apart.
 */
export function MentionBackdrop({ box, text, names, className }: { box: RefObject<HTMLTextAreaElement | null>; text: string; names: readonly string[]; className: string }) {
  const back = useRef<HTMLDivElement>(null);
  const shown = names.length > 0 && names.some((n) => text.includes(`@${n}`));
  useLayoutEffect(() => {
    const el = box.current;
    if (!shown || !el) return;
    const follow = () => {
      if (!back.current) return;
      // Without the scrollbar, where there is one, so the lines break at the same words.
      back.current.style.width = `${el.clientWidth}px`;
      back.current.style.height = `${el.clientHeight}px`;
      back.current.scrollTop = el.scrollTop;
    };
    follow();
    const size = new ResizeObserver(follow);
    size.observe(el);
    el.addEventListener("scroll", follow, { passive: true });
    return () => {
      size.disconnect();
      el.removeEventListener("scroll", follow);
    };
  }, [box, shown, text]);
  if (!shown) return null;
  return (
    <div ref={back} aria-hidden className={`pointer-events-none absolute top-0 left-0 overflow-hidden break-words whitespace-pre-wrap text-transparent ${className}`}>
      {mentionParts(text, names).map((p, i) =>
        p.name ? (
          <span key={i} className="rounded-md bg-accent/20 [box-decoration-break:clone] [-webkit-box-decoration-break:clone]">
            {p.text}
          </span>
        ) : (
          p.text
        ),
      )}
      {/* A last empty line keeps its height, as in the box. */}
      {"\n"}
    </div>
  );
}
