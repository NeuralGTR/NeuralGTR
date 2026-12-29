"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { AlertIcon, CheckIcon, FolderIcon, UploadIcon } from "@/components/ui/icons";
import { useLocalImport } from "@/hooks/use-local-models";
import { selectKey } from "@/lib/i18n/core";
import type { ImportView } from "@/lib/models/local-models";

import { FitNote, gbOf, getBtn } from "./local-models-settings";

const quietBtn = "flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-border px-3.5 text-sm transition-colors hover:bg-hover disabled:opacity-40";
const UV_URL = "https://docs.astral.sh/uv/getting-started/installation/";

/** A number of weights as people say it: 4.0 billion, 135 million. */
const paramsOf = (n: number) => (n >= 1e9 ? { n: Math.round(n / 1e8) / 10, unit: "billion" } : { n: Math.max(1, Math.round(n / 1e6)), unit: "million" });

/**
 * Settings → Models → On this computer → **Import Safetensors weights** (docs/product/local-models.md#importing-safetensors-weights):
 * a Hugging Face model or a folder of weights becomes a GGUF model in the list. The sizes, the fit and the disk it needs
 * show before anything is downloaded; the import runs in the main process and can be stopped at any point.
 */
export function LocalImport({ platform }: { platform?: string }) {
  const t = useTranslations("localModels.import");
  const { view, error, check, checkFolder, setQuant, start, cancel } = useLocalImport();
  const [repo, setRepo] = useState("");

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <p className="px-1 text-xs leading-4 text-muted">{t("hint")}</p>
      {(view.status === "idle" || view.status === "failed" || view.status === "done") && (
        <div className="flex flex-col gap-2">
          <form
            className="flex gap-2 max-sm:flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (repo.trim()) check(repo.trim());
            }}
          >
            <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-border px-4 focus-within:border-foreground/40">
              <UploadIcon size={15} className="shrink-0 text-muted" />
              <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={t("placeholder")} aria-label={t("label")} maxLength={300} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
            </label>
            <button type="submit" disabled={!repo.trim()} className={`${quietBtn} min-h-11 justify-center px-4`}>
              {t("check")}
            </button>
          </form>
          <button type="button" onClick={() => checkFolder()} className={`${quietBtn} min-h-11 self-start px-4`}>
            <FolderIcon size={15} /> {t("folder")}
          </button>
        </div>
      )}
      <ImportState view={view} platform={platform} onQuant={setQuant} onStart={start} onCancel={cancel} />
      {error && <p className="text-sm text-danger">{error}</p>}
    </section>
  );
}

function ImportState({ view, platform, onQuant, onStart, onCancel }: { view: ImportView; platform?: string; onQuant: (q: string) => void; onStart: () => void; onCancel: () => void }) {
  const t = useTranslations("localModels.import");
  const box = "flex flex-col gap-2 rounded-2xl border border-border px-4 py-3";
  switch (view.status) {
    case "idle":
      return null;
    case "checking":
      return (
        <div className={`${box} flex-row! items-center justify-between`}>
          <p className="shimmer-text min-w-0 truncate text-sm text-muted">{t("checking", { source: view.source })}</p>
          <button type="button" onClick={onCancel} className={quietBtn}>
            {t("cancel")}
          </button>
        </div>
      );
    case "checked": {
      const p = paramsOf(view.params);
      return (
        <div className={box}>
          <p className="text-sm font-medium break-all">{view.source}</p>
          <p className="text-xs leading-4 text-muted">
            {t("summary", { params: p.n, unit: p.unit, download: view.download ? gbOf(view.download) : 0, folder: view.remote ? "no" : "yes" })}
          </p>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            {t("size")}
            <select value={view.quant} onChange={(e) => onQuant(e.target.value)} className="min-h-9 rounded-full border border-border bg-background px-3 text-sm">
              {view.quants.map((q) => (
                <option key={q} value={q}>
                  {q === "F16" ? t("unquantized") : q}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted">{t("result", { size: gbOf(view.result), disk: gbOf(view.disk) })}</span>
          </label>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <FitNote fit={view.fit} platform={platform} compact />
          </div>
          {!view.uv && (
            <p className="flex items-start gap-1.5 text-xs leading-4 text-danger">
              <AlertIcon size={13} className="mt-px shrink-0" />
              <span>
                {t.rich("noUv", {
                  link: (chunks) => (
                    <a href={UV_URL} target="_blank" rel="noreferrer" className="underline">
                      {chunks}
                    </a>
                  ),
                })}
              </span>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={view.diskShort || !view.uv || view.params <= 0} onClick={onStart} className={getBtn}>
              <UploadIcon size={14} /> {t("start")}
            </button>
            <button type="button" onClick={onCancel} className={quietBtn}>
              {t("cancel")}
            </button>
          </div>
        </div>
      );
    }
    case "working":
      return (
        <div className={box}>
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-sm">
              <span className="font-medium break-all">{view.source}</span> <span className="text-muted">{view.quant}</span>
              <span className="block text-xs leading-4 text-muted">{t("step", { step: view.step })}</span>
            </p>
            <button type="button" onClick={() => window.confirm(t("confirmStop")) && onCancel()} className={quietBtn}>
              {t("stop")}
            </button>
          </div>
          <div role="progressbar" aria-label={t("progressLabel")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.progress === null ? undefined : Math.round(view.progress * 100)} className="h-1.5 overflow-hidden rounded-full bg-surface">
            <div className={`h-full rounded-full bg-accent transition-[width] ${view.progress === null ? "w-1/4 animate-pulse" : ""}`} style={view.progress === null ? undefined : { width: `${Math.max(2, view.progress * 100)}%` }} />
          </div>
        </div>
      );
    case "done":
      return (
        <p className="flex items-center gap-1.5 rounded-2xl bg-surface px-4 py-3 text-sm">
          <CheckIcon size={14} className="shrink-0 text-emerald-600" /> {t("done", { name: view.name, size: gbOf(view.size) })}
        </p>
      );
    case "failed":
      return (
        <div className="flex flex-col gap-1 rounded-2xl border border-danger/40 px-4 py-3">
          <p className="text-sm text-danger">
            {view.error === "no-uv"
              ? t.rich("noUv", {
                  link: (chunks) => (
                    <a href={UV_URL} target="_blank" rel="noreferrer" className="underline">
                      {chunks}
                    </a>
                  ),
                })
              : t("errors", { error: selectKey(view.error), detail: view.error === "source" ? selectKey(view.detail) : "" })}
          </p>
          {view.detail && view.error !== "source" && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer select-none">{t("details")}</summary>
              <pre className="mt-1 max-h-40 overflow-auto font-mono text-[11px] whitespace-pre-wrap">{view.detail}</pre>
            </details>
          )}
        </div>
      );
  }
}
