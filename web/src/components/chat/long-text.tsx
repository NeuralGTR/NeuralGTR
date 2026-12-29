"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { ChevronDownIcon } from "@/components/ui/icons";
import { isLongMessage, quoteParts } from "@/lib/chat/side-question";

import { MentionText } from "./mention-backdrop";

/**
 * Your text with the parts you quoted from a reply ("> …") shown as quotes, not as raw "> " lines.
 * A message with no quote is the plain text. `pictures`: the attached pictures' names, shown as chips where they are mentioned.
 */
export function Quoted({ text, pictures = [] }: { text: string; pictures?: readonly string[] }) {
  const parts = quoteParts(text);
  if (!parts.some((p) => p.quote)) return <MentionText text={text} names={pictures} />;
  return (
    <span className="flex flex-col gap-2">
      {parts.map((p, i) =>
        p.quote ? (
          <span key={i} className="border-l-2 border-foreground/30 pl-3 text-muted">
            {p.text}
          </span>
        ) : (
          <span key={i}>
            <MentionText text={p.text} names={pictures} />
          </span>
        ),
      )}
    </span>
  );
}

/**
 * A message you sent, folded to its first lines with **Show more** when it is long (a pasted document, a log;
 * docs/product/web.md#long-messages). Only the view folds: the whole text is still what the model reads and Copy
 * copies. Chats' bubbles and Code's use it; `className` is the bubble, `children` its content (`text` when unset).
 */
export function LongText({ text, className, title, children }: { text: string; className: string; title?: string; children?: ReactNode }) {
  const t = useTranslations("chat.longText");
  const long = isLongMessage(text);
  const [open, setOpen] = useState(false);
  const folded = long && !open;
  return (
    <>
      <div title={title} className={`${className} ${folded ? "max-h-56 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]" : ""}`}>
        {children ?? <Quoted text={text} />}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="label inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-muted hover:bg-hover hover:text-foreground"
        >
          {open ? t("showLess") : t("showMore")}
          <ChevronDownIcon size={12} className={open ? "rotate-180" : ""} />
        </button>
      )}
    </>
  );
}
