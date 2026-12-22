import type { ReactNode } from "react";

import { ChevronDownIcon } from "@/components/ui/icons";

/**
 * One quiet line of a Code transcript (docs/product/code.md#a-quieter-transcript): an icon and a few words at the left
 * edge, like a run of tool calls (`Lookups`), that opens to `children` when there is more. Thinking, summaries, retries
 * and the app's own notes all use it, so they read as one list.
 */
export function NoteRow({ icon, label, active, children }: { icon: ReactNode; label: ReactNode; /** Happening now: the words shimmer. */ active?: boolean; children?: ReactNode }) {
  const line = (
    <>
      <span className="flex size-3.5 shrink-0 items-center justify-center">{icon}</span>
      <span className={`min-w-0 ${active ? "shimmer-text" : ""}`}>{label}</span>
    </>
  );
  if (!children)
    return (
      <p role={active ? "status" : undefined} className="flex min-h-9 max-w-full items-center gap-2 px-1 text-left text-sm text-muted">
        {line}
      </p>
    );
  return (
    <details className="group/note max-w-full">
      <summary className="inline-flex min-h-9 max-w-full cursor-pointer list-none items-center gap-2 rounded-lg px-1 text-left text-sm text-muted select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        {line}
        <ChevronDownIcon size={12} className="shrink-0 transition-transform group-open/note:rotate-180" />
      </summary>
      <div className="mt-1 border-l border-border pl-3 text-sm leading-6 text-muted">{children}</div>
    </details>
  );
}
