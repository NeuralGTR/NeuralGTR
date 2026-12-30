"use client";

import { useState } from "react";

import { useTranslations } from "next-intl";

import { CloseIcon } from "@/components/ui/icons";
import { useDesktopUpdates } from "@/hooks/use-desktop-updates";
import { useHandoverWords } from "@/hooks/use-handover-words";
import { startHandover, stopHandover, useHandover } from "@/lib/desktop/handover";
import { absoluteUrl } from "@/lib/site-url";

import { secondaryBtn } from "./settings-controls";

/**
 * "The new NeuralGTR is here" above the message box of the desktop app, once the update feed names a release to move to
 * (docs/product/desktop.md#moving-to-the-native-app). Its one button starts what Settings → Your data does; then it says how
 * that stands. Closed, it stays away until the app is opened again; after the move it only comes back while a copy waits.
 */
export function NewAppBanner({ busy }: { busy: boolean }) {
  const t = useTranslations("settings.handover");
  const tc = useTranslations("common.actions");
  const app = useDesktopUpdates().view?.newApp;
  const state = useHandover();
  const words = useHandoverWords();
  const [closed, setClosed] = useState(false);
  if (!app || !state || state.status === "off" || closed || busy) return null;
  const says = words(state);
  if (!says && app.moved) return null;
  const going = state.status === "open" || state.status === "giving";
  const ready = state.status === "kept" || state.status === "done";
  return (
    <div role="status" className="mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center justify-end gap-2 rounded-2xl border border-border bg-background py-2 pl-4 pr-2 shadow-soft">
      <p className="min-w-60 flex-1 text-sm">
        {says ?? t("here")}
        {!says && (
          <>
            {" "}
            {t.rich("policy", {
              link: (words) => (
                <a href={absoluteUrl("/privacy-policy")} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                  {words}
                </a>
              ),
            })}
          </>
        )}
        {(state.status === "install" || state.status === "kept") && (
          <>
            {" "}
            <a href={app.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t("download")}
            </a>
          </>
        )}
      </p>
      {going ? (
        <button type="button" onClick={() => void stopHandover()} className={secondaryBtn}>
          {t("stop")}
        </button>
      ) : (
        !ready && (
          <button
            type="button"
            disabled={state.status === "asking"}
            onClick={() => void startHandover()}
            className="shrink-0 rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            {t("title")}
          </button>
        )
      )}
      <button
        type="button"
        onClick={() => setClosed(true)}
        aria-label={tc("notNow")}
        title={tc("notNow")}
        className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-foreground"
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
