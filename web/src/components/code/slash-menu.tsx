"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import type { SlashCommand } from "@/lib/agent/commands";

/** A server's skill and a plugin's command say where they came from; their names start with it. */
const tag = (c: SlashCommand) => (c.source === "plugin" ? `Plugin · ${c.name.split(":")[0]}` : c.source === "mcp" ? `MCP · ${c.name.split(":")[0]}` : c.kind === "command" ? "Command" : c.kind === "skill" && c.source !== "built-in" ? "Skill" : "");

/**
 * The menu above the composer while a slash command is being typed (docs/product/code.md#skills-and-slash-commands).
 * The composer keeps the focus and handles the keys (arrows, Tab or Enter to pick, Escape to close).
 */
export function SlashMenu({ items, active, onPick, onHover }: { items: SlashCommand[]; active: number; onPick: (c: SlashCommand) => void; onHover: (i: number) => void }) {
  const t = useTranslations("code.slashMenu");
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if (!items.length) return null;
  return (
    <ul
      ref={list}
      id="slash-menu"
      role="listbox"
      aria-label={t("commands")}
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-auto rounded-2xl border border-border bg-background p-1 shadow-[var(--shadow-soft)]"
    >
      {items.map((c, i) => (
        <li
          key={c.name}
          id={`slash-${c.name}`}
          data-i={i}
          role="option"
          aria-selected={i === active}
          // Keep the focus in the textarea.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(c)}
          onMouseMove={() => i !== active && onHover(i)}
          className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 text-sm ${i === active ? "bg-hover" : ""}`}
        >
          <span className="shrink-0 font-mono text-[13px]">/{c.name}</span>
          {c.hint && <span className="hidden shrink-0 text-xs text-muted sm:inline">{c.hint}</span>}
          <span className="min-w-0 flex-1 truncate text-right text-xs text-muted sm:text-left">{c.description}</span>
          {tag(c) && (
            <span className="max-w-40 shrink-0 truncate rounded-full border border-border px-2 text-[11px] text-muted">
              {tag(c)}
              {c.source === "user" ? t("yours") : ""}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
