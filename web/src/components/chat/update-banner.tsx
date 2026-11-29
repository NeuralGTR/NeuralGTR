"use client";

import { useState } from "react";

import { useTranslations } from "next-intl";

import { CloseIcon, RefreshIcon } from "@/components/ui/icons";
import { useUpdateCheck } from "@/hooks/use-update-check";

/**
 * "NeuralGTR was updated" above the message box when a newer build is being served
 * (docs/product/web.md#updates). It waits while a reply is being written, so nothing is cut off, and
 * never reloads by itself: the user picks the moment.
 */
export function UpdateBanner({ busy }: { busy: boolean }) {
  const t = useTranslations("updates");
  const tc = useTranslations("common.actions");
  const stale = useUpdateCheck();
  const [hidden, setHidden] = useState(false);
  if (!stale || hidden || busy) return null;
  return (
    <div role="status" className="mx-auto mb-2 flex w-full max-w-3xl items-center gap-2 rounded-2xl border border-border bg-background py-2 pl-4 pr-2 shadow-soft">
      <p className="min-w-0 flex-1 text-sm">{t("updated")}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90"
      >
        <RefreshIcon size={14} /> {tc("reload")}
      </button>
      <button
        type="button"
        onClick={() => setHidden(true)}
        aria-label={tc("notNow")}
        title={tc("notNow")}
        className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-foreground"
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
