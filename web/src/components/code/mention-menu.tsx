"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import type { MentionOption } from "@/lib/agent/mentions";

export const mentionKey = (o: MentionOption) => (o.kind === "reference" ? `ref:${o.name}` : o.path);

/**
 * The menu above the composer while an `@` mention is being typed (docs/product/code.md#mentions): references,
 * folders and files. The composer keeps the focus and handles the keys (arrows, Tab or Enter to pick, Escape to close).
 * With nothing to offer it says why (`empty`: the project has no files yet, or none match), so an `@` never goes unanswered.
 */
export function MentionMenu({
  items,
  active,
  empty,
  onPick,
  onHover,
}: {
  items: MentionOption[];
  active: number;
  empty: { query: string; noFiles: boolean } | null;
  onPick: (o: MentionOption) => void;
  onHover: (i: number) => void;
}) {
  const t = useTranslations("code.mentionMenu");
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if (!items.length) {
    if (!empty) return null;
    return (
      <p role="status" className="absolute inset-x-0 bottom-full z-20 mb-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm text-muted shadow-[var(--shadow-soft)]">
        {empty.noFiles ? t("noFiles") : t("noMatch", { query: empty.query })}
      </p>
    );
  }
  return (
    <ul
      ref={list}
      id="mention-menu"
      role="listbox"
      aria-label={t("label")}
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-auto rounded-2xl border border-border bg-background p-1 shadow-[var(--shadow-soft)]"
    >
      {items.map((o, i) => {
        const path = o.kind === "reference" ? o.name : o.path;
        const cut = o.kind === "reference" ? -1 : path.replace(/\/$/, "").lastIndexOf("/");
        return (
          <li
            key={mentionKey(o)}
            id={`mention-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === active}
            // Keep the focus in the textarea.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(o)}
            onMouseMove={() => i !== active && onHover(i)}
            className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 text-sm ${i === active ? "bg-hover" : ""}`}
          >
            <span className="shrink-0 font-mono text-[13px]">@{path.slice(cut + 1)}</span>
            <span className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted sm:text-left" dir="rtl">
              {/* Cut at its start when it is long, but still read left to right: `src/`, not `/src`. */}
              <bdi dir="ltr">{o.kind === "reference" ? o.source : path.slice(0, cut + 1)}</bdi>
            </span>
            {o.kind !== "file" && (
              <span className="shrink-0 rounded-full border border-border px-2 text-[11px] text-muted">{o.kind === "reference" ? t("reference") : t("folder")}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
