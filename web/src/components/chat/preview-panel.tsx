"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { CloseIcon, RefreshIcon } from "@/components/ui/icons";
import { closePreview, previewDocument, usePreview } from "@/lib/visuals/preview";

import { Markdown } from "./markdown";

/**
 * Side panel that renders HTML, SVG or Mermaid from a reply, or an artifact Code shared (also Markdown, drawn as a
 * reply is, and pictures). The frame is sandboxed (scripts allowed, no same-origin), so the code can't read this
 * app's chats or storage.
 */
export function PreviewPanel({ dark }: { dark: boolean }) {
  const t = useTranslations("chat.previewPanel");
  const preview = usePreview();
  const [reload, setReload] = useState(0);
  if (!preview) return null;
  const btn = "flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground";
  return (
    <aside
      aria-label={t("preview")}
      className="fixed inset-0 z-40 flex flex-col bg-background max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] md:static md:z-auto md:w-[46%] md:min-w-[360px] md:overflow-hidden md:border-l md:border-border"
    >
      <div className="flex h-16 shrink-0 items-center gap-1 border-b border-border px-4">
        <span className="min-w-0 truncate text-sm font-medium">{preview.title || t("preview")}</span>
        <span className="ml-1 shrink-0 rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs text-muted">{preview.lang}</span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {preview.lang !== "image" && <CopyButton text={preview.code} className={btn} />}
          <button type="button" onClick={() => setReload((n) => n + 1)} aria-label={t("reloadPreview")} title={t("reload")} className={btn}>
            <RefreshIcon size={15} />
          </button>
          <button type="button" onClick={closePreview} aria-label={t("closePreview")} title={t("close")} className={btn}>
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
      {preview.lang === "markdown" ? (
        <div key={reload} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <Markdown text={preview.code} />
        </div>
      ) : (
        <iframe
          key={`${reload}-${preview.code.length}`}
          title={t("preview")}
          sandbox="allow-scripts allow-modals allow-forms allow-popups"
          srcDoc={previewDocument(preview, dark)}
          className="min-h-0 w-full flex-1 bg-white"
        />
      )}
    </aside>
  );
}
