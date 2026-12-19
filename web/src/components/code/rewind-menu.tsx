"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useDismiss } from "@/hooks/use-dismiss";

import { RedoIcon, UndoIcon } from "@/components/ui/icons";
import type { RewindRestore } from "@/lib/agent/protocol";

const OPTIONS: { restore: RewindRestore; files: boolean }[] = [
  { restore: "all", files: true },
  { restore: "conversation", files: false },
  { restore: "files", files: true },
];

/**
 * The line above the box after a rewind (docs/product/code.md#rewind): **Redo** puts back what it took, until something
 * new happens in the session. `count`: how many rewinds can come back, one per click.
 */
export function RedoLine(props: { count: number; disabled?: boolean; onRedo: () => void }) {
  const t = useTranslations("code.rewindMenu");
  return (
    <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm">
      <span className="text-muted">{t("redoLine", { count: props.count })}</span>
      <button
        type="button"
        disabled={props.disabled}
        onClick={props.onRedo}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 font-medium hover:bg-hover disabled:opacity-40 max-sm:h-10"
      >
        <RedoIcon size={13} /> {t("redo")}
      </button>
    </div>
  );
}

/**
 * **Rewind** under a message and in the Inspector (docs/product/code.md#rewind): what to put back, picked in a small
 * menu. `hasCheckpoint`: the message has a checkpoint, so its files can go back (without one only the conversation can).
 */
export function RewindMenu(props: {
  hasCheckpoint: boolean;
  disabled?: boolean;
  /** Shown before hover on wide screens only (the transcript); always shown in the Inspector. */
  quiet?: boolean;
  onRewind: (restore: RewindRestore) => void;
}) {
  const t = useTranslations("code.rewindMenu");
  const text: Record<RewindRestore, { label: string; detail: string }> = {
    all: { label: t("options.all"), detail: t("options.allDetail") },
    conversation: { label: t("options.conversation"), detail: t("options.conversationDetail") },
    files: { label: t("options.files"), detail: t("options.filesDetail") },
  };
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const options = OPTIONS.filter((o) => props.hasCheckpoint || !o.files);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={t("goBackToBefore")}
        className={`flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-40 ${
          props.quiet && !open ? "opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100" : ""
        }`}
      >
        <UndoIcon size={13} /> {t("rewind")}
      </button>
      {open && (
        <>
          <div
            role="menu"
            aria-label={t("rewind")}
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
                <span className="font-medium">{text[o.restore].label}</span>
                <span className="text-xs text-muted">{text[o.restore].detail}</span>
              </button>
            ))}
            {!props.hasCheckpoint && <p className="px-3 py-2 text-xs text-muted">{t("noCheckpointWasSaved")}</p>}
          </div>
        </>
      )}
    </div>
  );
}
