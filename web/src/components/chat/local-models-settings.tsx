"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { CheckIcon, ChevronDownIcon, ChipIcon, DownloadIcon, FolderIcon, LinkIcon, SearchIcon, TrashIcon } from "@/components/ui/icons";
import { BrandTile } from "@/components/ui/provider-logos";
import { useLocalStatus, useModelSearch } from "@/hooks/use-local-models";
import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { downloadBusy, downloadShare, getAndStart, startLocalModel, type DownloadState, type Fit, type Hardware, type LocalModel, type LocalStatus } from "@/lib/models/local-models";
import { makerFromName } from "@/lib/models/model-strengths";

/** File sizes as Hugging Face shows them (GB of 10^9 bytes), one decimal under 10. */
export const gbOf = (n: number) => (n >= 1e10 ? Math.round(n / 1e9) : Math.round(n / 1e8) / 10);
/** Memory as computers are sold (16 GB of 2^30 bytes). */
const memOf = (n: number) => Math.round(n / 1024 ** 3);
const deviceOf = (platform: string | undefined) => (platform === "darwin" ? "mac" : "other");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const code = (chunks: ReactNode) => <code className="font-mono text-[13px] text-foreground">{chunks}</code>;

export const getBtn =
  "flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85 disabled:opacity-40";
const quietBtn = "flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-border px-3.5 text-sm transition-colors hover:bg-hover disabled:opacity-40";
const card = "rounded-2xl border border-border bg-background";
const sectionTitle = "text-sm font-semibold";

/** "Recommended", or a plain warning that a model may not fit (never a block: any model downloads). */
export function FitNote({ fit, platform, compact = false }: { fit: Fit; platform?: string; compact?: boolean }) {
  const t = useTranslations("localModels.fit");
  const where = fit.gpu && platform !== "darwin" ? "gpu" : deviceOf(platform);
  const values = { need: Math.max(1, Math.round(fit.need / 1e9)), memory: memOf(fit.memory), where };
  const warning = fit.level === "tight" ? t("tight", values) : t("tooBig", values);
  return (
    <>
      {fit.level === "fits" ? (
        <span title={t("recommendedTip")} className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600">
          <CheckIcon size={11} /> {t("recommended")}
        </span>
      ) : compact ? (
        <span title={warning} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${fit.level === "too-big" ? "bg-danger/10 text-danger" : "bg-amber-500/15 text-amber-600"}`}>
          {fit.level === "tight" ? t("tightShort") : t("tooBigShort")}
        </span>
      ) : (
        <span className={`text-xs leading-4 ${fit.level === "too-big" ? "text-danger" : "text-muted"}`}>{warning}</span>
      )}
      {fit.diskShort && <span className="text-xs text-danger">{t("disk")}</span>}
    </>
  );
}

/** The running download: name, bar, size and Cancel; or what went wrong, with Dismiss. */
export function DownloadPanel({ download }: { download: DownloadState }) {
  const t = useTranslations("localModels.download");
  if (download.status === "idle") return null;
  if (download.status === "failed")
    return (
      <div role="alert" className="flex flex-wrap items-start gap-2 rounded-2xl border border-danger/40 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t("failed", { name: download.label })}</p>
          <p className="mt-0.5 text-xs leading-4 text-muted">{download.error}</p>
        </div>
        <button type="button" onClick={() => void desktopCall("local-models:dismiss")} className={quietBtn}>
          {t("dismiss")}
        </button>
      </div>
    );
  const share = downloadShare(download);
  return (
    <div className={`${card} flex flex-col gap-2.5 px-4 py-3`}>
      <div className="flex items-center gap-3">
        <BrandTile maker={makerFromName(download.label)} name={download.label} size={32} />
        <p className="min-w-0 flex-1 truncate text-sm" aria-live="polite">
          {download.status === "preparing"
            ? t("preparing", { name: download.label })
            : download.total
              ? t("progress", { name: download.quant ? `${download.label} ${download.quant}` : download.label, done: gbOf(download.done), total: gbOf(download.total) })
              : t("progressUnknown", { name: download.label, done: gbOf(download.done) })}
        </p>
        <button type="button" onClick={() => void desktopCall("local-models:cancel-downloads")} className={quietBtn}>
          {t("cancel")}
        </button>
      </div>
      <div
        role="progressbar"
        aria-label={t("progressLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : Math.round(share * 100)}
        className="h-1.5 overflow-hidden rounded-full bg-surface"
      >
        <div className={`h-full rounded-full bg-accent transition-[width] ${share === null ? "w-1/4 animate-pulse" : ""}`} style={share === null ? undefined : { width: `${Math.max(2, share * 100)}%` }} />
      </div>
    </div>
  );
}

/** "Running" with a green dot, "Starting…" with a pulsing one, nothing when stopped. */
export function RunState({ model }: { model: LocalModel }) {
  const t = useTranslations("localModels.installed");
  if (!model.running) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/80">
      <span className={`size-1.5 rounded-full bg-emerald-500 ${model.running.ready ? "" : "animate-pulse"}`} aria-hidden />
      {model.running.ready ? t("running") : t("starting")}
    </span>
  );
}

function HardwareCard({ hw }: { hw: Hardware }) {
  const t = useTranslations("localModels.hardware");
  const gpu = !hw.gpu ? "none" : hw.gpu.unified ? "unified" : "other";
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background text-muted">
        <ChipIcon size={18} />
      </span>
      <p className="min-w-0 text-sm leading-5">
        {t("summary", { device: deviceOf(hw.platform), memory: memOf(hw.memory), gpu, gpuName: hw.gpu?.name ?? "", vram: hw.gpu ? memOf(hw.gpu.vram) : 0 })}
        {hw.freeDisk !== null && <span className="block text-xs text-muted">{t("disk", { free: Math.floor(hw.freeDisk / 1e9) })}</span>}
      </p>
    </div>
  );
}

/**
 * Hugging Face results for `query`, each with Get (the size that suits this computer, then started). Settings shows
 * every size behind Sizes; the model picker (`compact`) shows the first few, one line each.
 */
export function ModelSearchResults({ query, compact = false, onError }: { query: string; compact?: boolean; onError: (error: string) => void }) {
  const t = useTranslations("localModels");
  const { search, toggleSizes } = useModelSearch(query);
  const status = useLocalStatus();
  const platform = desktopBridge()?.platform;
  const downloading = !!status && downloadBusy(status.download);
  const get = (repo: string, file?: string) => void getAndStart(repo, file).then((r) => r && onError(r.started ? t("download.startFailed", { error: r.error }) : r.error));

  if (search.status === "idle") return null;
  if (search.status === "searching") return <p className="shimmer-text px-1.5 py-2 text-xs text-muted">{t("search.searching")}</p>;
  if (search.status === "failed") return <p className="px-1.5 py-2 text-sm text-danger">{t("search.failed", { error: search.error })}</p>;
  if (!search.results.length) return <p className="px-1.5 py-2 text-xs text-muted">{t("search.empty", { query: search.query })}</p>;
  const results = compact ? search.results.slice(0, 5) : search.results;
  return (
    <ul className={compact ? "flex flex-col" : `${card} flex flex-col divide-y divide-border overflow-hidden`}>
      {results.map((r) => {
        const [owner, name] = r.repo.split("/");
        const open = search.open?.repo === r.repo ? search.open : null;
        return (
          <li key={r.repo} className={compact ? "" : "flex flex-col gap-2 px-4 py-3"}>
            <div className={`flex items-center gap-3 ${compact ? "rounded-xl px-1.5 py-2 transition-colors hover:bg-hover" : "flex-wrap"}`}>
              <BrandTile maker={makerFromName(r.repo)} name={name} size={compact ? 32 : 36} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate text-sm" title={r.repo}>
                  <span className="font-medium">{name}</span> <span className="text-muted">{owner}</span>
                </p>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {r.params && <span>{t("search.params", { params: Math.round(r.params / 1e8) / 10 })}</span>}
                  {r.size && <span>{t("sizeAbout", { size: gbOf(r.size) })}</span>}
                  {!compact && <span>{t("search.downloads", { count: r.downloads })}</span>}
                  {r.gated ? <span className="text-danger">{t("search.gated")}</span> : r.fit && <FitNote fit={r.fit} platform={platform} compact />}
                </p>
              </div>
              {!compact && (
                <button type="button" onClick={() => toggleSizes(r.repo)} aria-expanded={!!open} className={quietBtn}>
                  {open ? t("search.hideSizes") : t("search.sizes")} <ChevronDownIcon size={13} className={open ? "rotate-180" : ""} />
                </button>
              )}
              <button
                type="button"
                disabled={downloading || r.gated}
                onClick={() => get(r.repo)}
                title={t("search.getTip")}
                aria-label={t("suggested.getName", { name })}
                className={compact ? `${getBtn} min-h-8 px-3 text-xs` : getBtn}
              >
                <DownloadIcon size={13} /> {t("search.get")}
              </button>
            </div>
            {open?.status === "loading" && <p className="text-xs text-muted">{t("search.loadingSizes")}</p>}
            {open?.status === "failed" && <p className="text-xs text-danger">{open.error}</p>}
            {open?.status === "ready" &&
              (open.files.quants.length ? (
                <ul className="flex flex-col divide-y divide-border rounded-xl bg-surface px-3">
                  {open.files.quants.map((q) => (
                    <li key={q.file} className="flex flex-wrap items-center gap-2 py-2">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono text-[13px]" title={q.file}>
                          {q.quant}
                        </span>
                        <span className="text-sm text-muted">{t("size", { size: gbOf(q.size) })}</span>
                        {q.parts > 1 && <span className="text-xs text-muted">{t("search.parts", { count: q.parts })}</span>}
                        {open.files.pick === q.file && <span className="rounded-full bg-foreground px-2 py-px text-[11px] font-medium text-background">{t("search.pick")}</span>}
                        <FitNote fit={q.fit} platform={platform} compact />
                      </div>
                      <button type="button" disabled={downloading || open.files.gated} onClick={() => get(r.repo, q.file)} className={quietBtn}>
                        <DownloadIcon size={14} /> {t("search.get")}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">{t("search.noSizes")}</p>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Settings → Models → On this computer, in NeuralGTR Desktop only (docs/product/desktop.md#local-models): what this
 * computer has, your downloaded models (start, stop, remove), models recommended for it, a Hugging Face search that
 * downloads the right size in one click (any model, with a warning when it may not fit), a GGUF file or a link.
 * A running model joins the model picker.
 */
export function LocalModelsSettings({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("localModels");
  const status = useLocalStatus(onChanged);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("");
  const platform = desktopBridge()?.platform;
  const device = deviceOf(platform);

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };
  const act = (key: string, channel: string, arg?: unknown) => run(key, () => desktopCall<LocalStatus>(channel, arg));

  const downloading = !!status && downloadBusy(status.download);
  const get = (repo: string) => {
    setError(null);
    void getAndStart(repo).then((r) => r && setError(r.started ? t("download.startFailed", { error: r.error }) : r.error));
  };

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-5 text-muted">{t("intro")}</p>
        {status && <HardwareCard hw={status.hardware} />}
        {status && !status.server && (
          <p className="rounded-2xl border border-border px-4 py-3 text-sm leading-5 text-muted">
            {t("server.missing")} {platform === "darwin" ? t.rich("server.mac", { code }) : platform === "win32" ? t.rich("server.windows", { code }) : t.rich("server.linux", { code })}
          </p>
        )}
        {status && <DownloadPanel download={status.download} />}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>

      <section className="flex flex-col gap-2">
        <h3 className={sectionTitle}>{t("installed.title")}</h3>
        {status?.models.length ? (
          <ul className={`${card} flex flex-col divide-y divide-border overflow-hidden`}>
            {status.models.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <BrandTile maker={makerFromName(m.repo ?? m.name)} name={m.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={m.path}>
                    {m.name}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span>{m.quant ? t("sizeQuant", { quant: m.quant, size: gbOf(m.size) }) : t("size", { size: gbOf(m.size) })}</span>
                    {m.running ? <RunState model={m} /> : m.fit.level !== "fits" && <FitNote fit={m.fit} platform={platform} compact />}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!!busy || !status.server}
                  onClick={() => void (m.running ? act(m.id, "local-models:stop", { id: m.id }) : run(m.id, () => startLocalModel(m.id)))}
                  className={m.running ? quietBtn : getBtn}
                >
                  {busy === m.id ? "…" : m.running ? t("installed.stop") : t("installed.start")}
                </button>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() =>
                    window.confirm(m.managed ? t("installed.confirmDelete", { name: m.name }) : t("installed.confirmForget", { name: m.name })) &&
                    void act(m.id, "local-models:remove", { id: m.id })
                  }
                  aria-label={t("installed.remove", { name: m.name })}
                  title={t("installed.remove", { name: m.name })}
                  className="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger"
                >
                  <TrashIcon size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          status && <p className="rounded-2xl border border-dashed border-border px-4 py-4 text-sm text-muted">{t("installed.empty")}</p>
        )}
      </section>

      {!!status?.suggestions.length && (
        <section className="flex flex-col gap-2">
          <h3 className={sectionTitle}>{t("suggested.title", { device })}</h3>
          {!status.suggestions.some((s) => s.recommended) && <p className="text-xs text-muted">{t("suggested.none")}</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {status.suggestions.map((s) => (
              <li key={s.repo} className={`${card} flex items-center gap-3 px-3.5 py-3 ${s.top ? "border-foreground/40" : ""}`}>
                <BrandTile maker={makerFromName(s.repo)} name={s.name} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span>{t("sizeAbout", { size: gbOf(s.size) })}</span>
                    <FitNote fit={s.fit} platform={platform} compact />
                  </p>
                </div>
                <button type="button" disabled={downloading} onClick={() => get(s.repo)} aria-label={t("suggested.getName", { name: s.name })} title={t("search.getTip")} className={getBtn}>
                  <DownloadIcon size={14} /> {t("suggested.get")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className={sectionTitle}>{t("search.title")}</h3>
        <label className="flex min-h-11 items-center gap-2 rounded-full border border-border px-4 focus-within:border-foreground/40">
          <SearchIcon size={15} className="shrink-0 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.label")}
            maxLength={100}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
        <p className="px-1 text-xs leading-4 text-muted">{t("search.hint")}</p>
        <ModelSearchResults query={query} onError={setError} />
      </section>

      <details className={`${card} group px-4 py-3`}>
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium select-none">
          {t("more.title")}
          <ChevronDownIcon size={14} className="text-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          <button type="button" disabled={!!busy} onClick={() => void act("file", "local-models:add-file")} className={`${quietBtn} min-h-11 self-start px-4`}>
            <FolderIcon size={15} /> {t("more.addFile")}
          </button>
          <form
            className="flex gap-2 max-sm:flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              const link = url.trim();
              if (!link) return;
              setError(null);
              // A problem once it started shows in the download panel; one before (a bad link) comes back here.
              desktopCall<{ id: string | null }>("local-models:download", { url: link }).then(
                (r) => r.id && setUrl(""),
                (e) => setError(message(e)),
              );
            }}
          >
            <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-border px-4 focus-within:border-foreground/40">
              <LinkIcon size={15} className="shrink-0 text-muted" />
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("more.linkPlaceholder")} aria-label={t("more.linkLabel")} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
            </label>
            <button type="submit" disabled={downloading || !url.trim()} className={`${quietBtn} min-h-11 justify-center px-4`}>
              <DownloadIcon size={15} /> {t("more.download")}
            </button>
          </form>
        </div>
      </details>
    </div>
  );
}
