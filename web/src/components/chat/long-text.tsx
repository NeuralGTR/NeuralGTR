"use client";

import { useState, type ReactNode } from "react";

import { ChevronDownIcon } from "@/components/ui/icons";
import { isLongMessage } from "@/lib/chat/side-question";

/**
 * A message you sent, folded to its first lines with **Show more** when it is long (a pasted document, a log;
 * docs/product/web.md#long-messages). Only the view folds: the whole text is still what the model reads and Copy
 * copies. Chats' bubbles and Code's use it; `className` is the bubble, `children` its content (`text` when unset).
 */
export function LongText({ text, className, title, children }: { text: string; className: string; title?: string; children?: ReactNode }) {
  const long = isLongMessage(text);
  const [open, setOpen] = useState(false);
  const folded = long && !open;
  return (
    <>
      <div title={title} className={`${className} ${folded ? "max-h-56 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]" : ""}`}>
        {children ?? text}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="label inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-muted hover:bg-hover hover:text-foreground"
        >
          {open ? "Show less" : "Show more"}
          <ChevronDownIcon size={12} className={open ? "rotate-180" : ""} />
        </button>
      )}
    </>
  );
}
