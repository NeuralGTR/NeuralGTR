"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

/** What a call would run, line by line in a box that scrolls. While some of it is below the edge, it says how much: scroll bars can be hidden. */
export function WholeText({ text, className }: { text: string; className: string }) {
  const t = useTranslations("code.toolCard");
  const box = useRef<HTMLPreElement>(null);
  const [below, setBelow] = useState(0);
  const look = useCallback(() => {
    const el = box.current;
    if (el) setBelow(Math.max(0, Math.round((el.scrollHeight - el.scrollTop - el.clientHeight) / parseFloat(getComputedStyle(el).lineHeight))));
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    look();
    const size = new ResizeObserver(look);
    size.observe(el);
    return () => size.disconnect();
  }, [look, text]);
  return (
    <>
      <pre ref={box} onScroll={look} tabIndex={0} className={`overflow-auto px-3 py-2 font-mono break-words whitespace-pre-wrap ${className}`}>
        {text}
      </pre>
      {below > 0 && <p className="px-3 py-1 text-xs text-muted">{t("moreLines", { count: below })}</p>}
    </>
  );
}
