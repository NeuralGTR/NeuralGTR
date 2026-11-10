"use client";

import { useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { CloseIcon, RefreshIcon } from "@/components/ui/icons";
import { closePreview, previewDocument, usePreview } from "@/lib/preview";

/**
 * Side panel that renders HTML, SVG or Mermaid from a reply. The frame is sandboxed
 * (scripts allowed, no same-origin), so the code can't read this app's chats or storage.
 */
export function PreviewPanel({ dark }: { dark: boolean }) {
  const preview = usePreview();
  const [reload, setReload] = useState(0);
  if (!preview) return null;
  const btn = "flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground";
  return (
    <aside
      aria-label="Preview"
      className="fixed inset-0 z-40 flex flex-col bg-background md:static md:z-auto md:w-[46%] md:min-w-[360px] md:my-2.5 md:mr-2.5 md:overflow-hidden md:rounded-[28px] md:border md:border-border md:shadow-soft"
    >
      <div className="flex h-16 shrink-0 items-center gap-1 border-b border-border px-4">
        <span className="text-sm font-medium">Preview</span>
        <span className="ml-1 rounded-full bg-surface px-2.5 py-0.5 font-mono text-xs text-muted">{preview.lang}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <CopyButton text={preview.code} className={btn} />
          <button type="button" onClick={() => setReload((n) => n + 1)} aria-label="Reload preview" title="Reload" className={btn}>
            <RefreshIcon size={15} />
          </button>
          <button type="button" onClick={closePreview} aria-label="Close preview" title="Close" className={btn}>
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
      <iframe
        key={`${reload}-${preview.code.length}`}
        title="Preview"
        sandbox="allow-scripts allow-modals allow-forms allow-popups"
        srcDoc={previewDocument(preview, dark)}
        className="min-h-0 w-full flex-1 bg-white"
      />
    </aside>
  );
}
