"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/** A box that scrolls. While some of it is below the edge, it says how many lines (of 20px): scroll bars can be hidden. */
export function ScrollBox({ children, className }: { children: ReactNode; className: string }) {
  const t = useTranslations("code.toolCard");
  const box = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(0);
  const look = useCallback(() => {
    const el = box.current;
    if (el) setBelow(Math.max(0, Math.round((el.scrollHeight - el.scrollTop - el.clientHeight) / 20)));
  }, []);
  useEffect(look);
  useEffect(() => {
    const size = new ResizeObserver(look);
    for (const el of [box.current, inside.current]) if (el) size.observe(el);
    return () => size.disconnect();
  }, [look]);
  return (
    <>
      <div ref={box} onScroll={look} tabIndex={0} className={`overflow-auto ${className}`}>
        <div ref={inside}>{children}</div>
      </div>
      {below > 0 && <p className="px-3 py-1 text-xs text-muted">{t("moreLines", { count: below })}</p>}
    </>
  );
}

/** What a call would run, line by line. */
export const WholeText = ({ text }: { text: string }) => <pre className="px-3 py-2 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap">{text}</pre>;
