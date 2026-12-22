"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { DownloadIcon, ImageIcon } from "@/components/ui/icons";
import { BrandTile } from "@/components/ui/brand-tile";
import { useLocalStatus } from "@/hooks/use-local-models";
import { downloadBusy, downloadShare, getAndStart, startLocalModel, addFoundModel as addFound } from "@/lib/models/local-models";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { makerFromName } from "@/lib/models/model-strengths";

import { FitNote, gbOf, getBtn, ModelFacts, ModelSearchResults } from "./local-models-settings";

const smallBtn = `${getBtn} min-h-8 px-3 text-xs`;

/**
 * The model picker's "On this computer" extras, desktop only (docs/product/web.md#model-picker): the download in
 * progress, models here that may not fit (Start, which adds them to the picker), one Ollama or LM Studio has, the models recommended for this computer while none is
 * downloaded (Get: download, then start), and Hugging Face results for what's typed in the picker's search box.
 * Models that should run here are the picker's own rows, loaded when a message needs them; everything else is in Settings → Models → On this computer.
 */
export function LocalOffer({ query }: { query: string }) {
  const t = useTranslations("localModels.picker");
  const tf = useTranslations("localModels");
  const status = useLocalStatus();
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  if (!status) return null;
  const d = status.download;
  const q = query.trim().toLowerCase();
  const stopped = status.server ? status.models.filter((m) => !m.offered && m.jobs.includes("chat") && (!q || m.name.toLowerCase().includes(q))) : [];
  const found = !q && status.server && !status.models.length ? status.found.filter((f) => f.engine === "llama" && f.fit.level !== "too-big").slice(0, 2) : [];
  const offers = !found.length && !q && status.server && !status.models.length && !downloadBusy(d) ? status.suggestions.filter((s) => s.recommended).slice(0, 2) : [];
  // A model downloaded before image encoders came along: one at a time, so the picker stays a list of models.
  const blind = q || downloadBusy(d) ? undefined : status.models.find((m) => m.offered && m.images === "get");
  const start = (id: string, work: () => Promise<void> = () => startLocalModel(id)) => {
    setError(null);
    setStarting(id);
    work().then(
      () => setStarting(null),
      (e: unknown) => (setStarting(null), setError(e instanceof Error ? e.message : String(e))),
    );
  };

  return (
    <div className="flex flex-col px-1">
      {downloadBusy(d) && (
        <div className="flex items-center gap-3 px-1.5 py-2" aria-live="polite">
          <BrandTile maker={makerFromName(d.label)} name={d.label} size={32} />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="truncate text-sm">{t("downloading", { name: d.label })}</span>
            <span className="h-1 overflow-hidden rounded-full bg-surface">
              <span
                className={`block h-full rounded-full bg-accent ${downloadShare(d) === null ? "w-1/4 animate-pulse" : ""}`}
                style={downloadShare(d) === null ? undefined : { width: `${Math.max(2, downloadShare(d)! * 100)}%` }}
              />
            </span>
          </span>
        </div>
      )}
      {stopped.map((m) => (
        <div key={m.id} className="flex items-center gap-3 rounded-xl px-1.5 py-2">
          <BrandTile maker={makerFromName(m.repo ?? m.name)} name={m.name} size={32} className="opacity-70" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-foreground/80">{m.name}</span>
            <span className="truncate text-xs text-muted">{t("notRunning", { size: gbOf(m.size) })}</span>
          </span>
          <button type="button" disabled={!!starting} onClick={() => start(m.id)} className={smallBtn}>
            {starting === m.id ? t("starting") : t("start")}
          </button>
        </div>
      ))}
      {blind && (
        <div className="flex items-center gap-3 rounded-xl px-1.5 py-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface text-muted">
            <ImageIcon size={16} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{blind.name}</span>
            <span className="text-xs text-muted">{t("imagesOffer")}</span>
          </span>
          <button
            type="button"
            disabled={!!starting}
            onClick={() => start(blind.id, () => desktopCall("local-models:get-images", { id: blind.id }).then(() => undefined))}
            title={tf("installed.getImagesTip")}
            aria-label={tf("installed.getImages")}
            className={smallBtn}
          >
            <DownloadIcon size={13} /> {tf("suggested.get")}
          </button>
        </div>
      )}
      {found.map((f) => (
        <div key={f.id} className="flex items-center gap-3 rounded-xl px-1.5 py-2">
          <BrandTile maker={makerFromName(f.name)} name={f.name} size={32} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium">{f.name}</span>
            <span className="truncate text-xs text-muted">{t("foundIn", { app: f.app, size: gbOf(f.size) })}</span>
          </span>
          <button type="button" disabled={!!starting} onClick={() => start(f.id, () => addFound(f.id))} aria-label={tf("found.useName", { name: f.name })} className={smallBtn}>
            {starting === f.id ? t("starting") : tf("found.use")}
          </button>
        </div>
      ))}
      {offers.map((s) => (
        <div key={s.repo} className="flex items-center gap-3 rounded-xl px-1.5 py-2">
          <BrandTile maker={makerFromName(s.repo)} name={s.name} size={32} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-medium">{s.name}</span>
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
              {tf("suggested.download", { size: gbOf(s.size) })} <ModelFacts suggestion={s} /> <FitNote fit={s.fit} compact />
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              void getAndStart(s.repo).then((r) => r && setError(r.error));
            }}
            title={t("getTip", { size: tf("sizeAbout", { size: gbOf(s.size) }) })}
            aria-label={t("get", { name: s.name })}
            className={smallBtn}
          >
            <DownloadIcon size={13} /> {tf("suggested.get")}
          </button>
        </div>
      ))}
      {q.length >= 2 && (
        <>
          <p className="label px-1.5 pt-2 pb-0.5 text-[11px] font-medium text-muted">{t("fromHub")}</p>
          <ModelSearchResults query={query} compact onError={setError} />
        </>
      )}
      {(error || d.status === "failed") && <p className="px-1.5 pb-1 text-xs text-danger">{error ?? (d.status === "failed" ? d.error : null)}</p>}
    </div>
  );
}
