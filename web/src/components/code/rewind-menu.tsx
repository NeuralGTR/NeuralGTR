"use client";

import { useState } from "react";

import { UndoIcon } from "@/components/ui/icons";
import type { RewindRestore } from "@/lib/agent/protocol";

const OPTIONS: { restore: RewindRestore; label: string; detail: string; files: boolean }[] = [
  { restore: "all", label: "Files and conversation", detail: "Files go back to before this message, and the conversation from here on is removed.", files: true },
  { restore: "conversation", label: "Conversation only", detail: "The conversation from here on is removed; files stay as they are now.", files: false },
  { restore: "files", label: "Files only", detail: "Files go back to before this message; the conversation stays, and the agent is told.", files: true },
];

/**
 * **Rewind** under a message and in the Inspector (docs/product/desktop.md#rewind): what to put back, picked in a small
 * menu. `hasCheckpoint`: the message has a checkpoint, so its files can go back (without one only the conversation can).
 */
export function RewindMenu(props: {
  hasCheckpoint: boolean;
  disabled?: boolean;
  /** Shown before hover on wide screens only (the transcript); always shown in the Inspector. */
  quiet?: boolean;
  onRewind: (restore: RewindRestore) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = OPTIONS.filter((o) => props.hasCheckpoint || !o.files);
  return (
    <div className="relative">
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Go back to before this message"
        className={`flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-40 ${
          props.quiet && !open ? "opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100" : ""
        }`}
      >
        <UndoIcon size={13} /> Rewind
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div
            role="menu"
            aria-label="Rewind"
            className="fixed inset-x-4 bottom-24 z-20 rounded-xl border border-border bg-background p-1 text-sm shadow-[var(--shadow-pop)] sm:absolute sm:inset-x-auto sm:right-0 sm:bottom-auto sm:mt-1 sm:w-72"
          >
            {options.map((o) => (
              <button
                key={o.restore}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  props.onRewind(o.restore);
                }}
                className="flex w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-hover"
              >
                <span className="font-medium">{o.label}</span>
                <span className="text-xs text-muted">{o.detail}</span>
              </button>
            ))}
            {!props.hasCheckpoint && <p className="px-3 py-2 text-xs text-muted">No checkpoint was saved for this message, so its files can&apos;t be put back.</p>}
          </div>
        </>
      )}
    </div>
  );
}
