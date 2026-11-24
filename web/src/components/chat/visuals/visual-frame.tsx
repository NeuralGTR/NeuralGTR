"use client";

import type { ReactNode } from "react";

/** Button style shared by every visual's toolbar. */
export const toolBtn = "rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground aria-pressed:bg-hover aria-pressed:text-foreground";

/**
 * The hairline box around a chart, diagram or table in a reply: a label on the left
 * (chart type, row count), actions on the right, then the visual.
 */
export function VisualFrame({ label, title, actions, children }: { label: string; title?: string; actions: ReactNode; children: ReactNode }) {
  return (
    <figure className="not-prose my-4 overflow-hidden rounded-2xl border border-border">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs text-muted">
        <span className="min-w-0 truncate">
          <span className="font-mono">{label}</span>
          {title && <span className="ml-2 font-medium text-foreground">{title}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1">{actions}</span>
      </div>
      {children}
    </figure>
  );
}
