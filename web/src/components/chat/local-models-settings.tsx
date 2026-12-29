"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";

import { CheckIcon, ChevronDownIcon, ChipIcon, DownloadIcon, FolderIcon, ImageIcon, LinkIcon, MicIcon, PlusIcon, ScaleIcon, SearchIcon, SpeakerIcon, TrashIcon } from "@/components/ui/icons";
import { BrandTile } from "@/components/ui/brand-tile";
import { useLocalStatus, useModelSearch } from "@/hooks/use-local-models";
import { useReadAheadState } from "@/hooks/use-read-ahead";
import { readingOf } from "@/lib/models/read-ahead";
import { localConnectionId } from "@/lib/models/local-label";
import { externalModelId } from "@/lib/models/providers";
import { SPECIALISTS, type LocalJob, type SearchJob, type SpecialistJob } from "@/lib/models/local-jobs";
import type { CustomDraft } from "@/lib/models/local-custom";
import { LOAD_IN, LOAD_WHEN } from "@/lib/models/local-load";
import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { downloadBusy, downloadShare, getAndStart, startLocalModel, addFoundModel as addFound, type DownloadState, type Engine, type EnginesStatus, type Fit, type Hardware, type LocalModel, type LocalStatus, type Suggestion } from "@/lib/models/local-models";
import { makerFromName } from "@/lib/models/model-strengths";

import { AnywhereSettings } from "./anywhere-settings";
import { LocalImport } from "./local-import";
import { LocalApiSettings } from "./local-api-settings";
import { LocalSetupCard } from "./local-setup-card";

const LocalCustomEditor = dynamic(() => import("./local-custom-editor").then((m) => m.LocalCustomEditor), { ssr: false });
const LocalModelTry = dynamic(() => import("./local-model-try").then((m) => m.LocalModelTry), { ssr: false });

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

/** "Recommended", or a plain warning that a model may not fit (never a block: one too big is asked about before it downloads, desktop/src/local-models.ts). */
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

/** What a recommended model takes and what it got on our scoreboard, where we ran it. */
export function ModelFacts({ suggestion: s }: { suggestion: Pick<Suggestion, "fit" | "score"> }) {
  const t = useTranslations("localModels.suggested");
  return (
    <>
      <span title={t("memoryTip")}>{t("memory", { need: Math.max(1, Math.round(s.fit.need / 1e9)) })}</span>
      {s.score && (
        <span title={t("scoreTip", { date: s.score.date })}>
          {t("score", { code: s.score.code.passed, codeOf: s.score.code.of, chat: s.score.chat.passed, chatOf: s.score.chat.of })}
        </span>
      )}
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
  const ahead = readingOf(useReadAheadState(), externalModelId(localConnectionId(model.id), model.id));
  if (!model.running) return null;
  const ready = model.running.ready && !ahead;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/80">
      <span className={`size-1.5 rounded-full bg-emerald-500 ${ready ? "" : "animate-pulse"}`} aria-hidden />
      {ready ? t("running") : ahead ? t("preparing", { share: ahead.share ?? 0 }) : t("starting")}
    </span>
  );
}

/**
 * The faster GPU engine this computer would get (docs/product/local-models.md#faster-gpu-engines): an optional download
 * beside the bundled one, which models then run on; Use switches back, and a failed start says so.
 */
function EngineCard({ engines, disabled, act }: { engines: EnginesStatus; disabled: boolean; act: (channel: string, name: string | null) => void }) {
  const t = useTranslations("localModels.engine");
  const { offer, using, failed } = engines;
  const installed = engines.engines.filter((e) => e.installed);
  const offered = offer.engine ? engines.engines.find((e) => e.name === offer.engine) : undefined;
  if (!installed.length && !offered && offer.engine === null && offer.reason === "none" && !failed) return null;
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border px-4 py-3">
      <p className="text-sm leading-5">
        {using ? t("using", { engine: using }) : t("bundled")}
        {offer.engine === null && offer.reason === "driver" && <span className="block text-xs text-muted">{t("oldDriver", { gpu: offer.gpu, driver: offer.driver })}</span>}
        {offer.engine === null && offer.reason === "rocm" && <span className="block text-xs text-muted">{t("needsRocm", { gpu: offer.gpu })}</span>}
      </p>
      {failed && <p className="text-xs leading-4 text-danger">{t("failed", { engine: failed.name, log: failed.log.trim().split("\n").slice(-2).join(" ") })}</p>}
      <div className="flex flex-wrap gap-2">
        {offered && !offered.installed && offer.engine && (
          <button type="button" disabled={disabled} onClick={() => act("local-models:install-engine", offered.name)} className={getBtn} title={t("getTip")}>
            <DownloadIcon size={13} /> {offered.outdated ? t("update", { engine: offered.name, size: gbOf(offered.size) }) : t("get", { engine: offered.name, gpu: offer.gpu, size: gbOf(offered.size) })}
          </button>
        )}
        {installed.map((e) =>
          using === e.name ? (
            <button key={e.name} type="button" disabled={disabled} onClick={() => act("local-models:use-engine", null)} className={quietBtn}>
              {t("useBundled")}
            </button>
          ) : (
            <button key={e.name} type="button" disabled={disabled} onClick={() => act("local-models:use-engine", e.name)} className={quietBtn}>
              {t("use", { engine: e.name })}
            </button>
          ),
        )}
        {installed.map((e) => (
          <button key={`rm-${e.name}`} type="button" disabled={disabled} onClick={() => window.confirm(t("confirmRemove", { engine: e.name })) && act("local-models:remove-engine", e.name)} aria-label={t("remove", { engine: e.name })} className={quietBtn}>
            <TrashIcon size={14} />
          </button>
        ))}
      </div>
    </div>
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

const JOB_ICONS = { speak: SpeakerIcon, listen: MicIcon, decide: ScaleIcon, embed: SearchIcon } as const;

/** What a model that doesn't chat does, as a badge. */
function JobBadge({ job }: { job: SpecialistJob }) {
  const t = useTranslations("localModels.installed");
  const Icon = JOB_ICONS[job];
  return (
    <span title={t("jobTip", { job })} className="inline-flex items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-[11px] font-medium text-foreground">
      <Icon size={11} /> {t("job", { job })}
    </span>
  );
}

/** The job a model can be tried at in Settings: none for one that chats (the chat is where to try it) or only makes vectors. */
const tryJob = (jobs: readonly LocalJob[]) => (jobs.includes("chat") ? null : jobs.find((j) => j === "speak" || j === "listen" || j === "decide")) ?? null;

/** Models for one job to get in a click: they start, and Your models has **Try it** for them. */
function Specialists({ status, downloading, get }: { status: LocalStatus; downloading: boolean; get: (repo: string) => void }) {
  const t = useTranslations("localModels");
  const offered = SPECIALISTS.filter((s) => !status.models.some((m) => m.repo === s.repo));
  if (!offered.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className={sectionTitle}>{t("specialists.title")}</h3>
      <p className="text-xs leading-4 text-muted">{t("specialists.hint")}</p>
      <ul className={`${card} flex flex-col divide-y divide-border overflow-hidden`}>
        {offered.map((s) => (
          <li key={s.repo} className="flex items-center gap-3 px-4 py-3">
            <BrandTile maker={makerFromName(s.name)} name={s.name} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="truncate text-sm font-medium" title={s.name}>
                {s.name}
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <JobBadge job={s.job} />
                <span>{t("suggested.download", { size: gbOf(s.size) })}</span>
                <span>{s.license}</span>
              </p>
            </div>
            <button type="button" disabled={downloading} onClick={() => get(s.repo)} aria-label={t("suggested.getName", { name: s.name })} title={t("search.getTip")} className={getBtn}>
              <DownloadIcon size={14} /> {t("suggested.get")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Hugging Face results for `query`, each with Get (the size that suits this computer, then started). Settings shows
 * every size behind Sizes; the model picker (`compact`) shows the first few, one line each.
 */
export function ModelSearchResults({ query, engine = "llama", job = "chat", compact = false, onError }: { query: string; engine?: Engine; job?: SearchJob; compact?: boolean; onError: (error: string) => void }) {
  const t = useTranslations("localModels");
  const { search, toggleSizes } = useModelSearch(query, engine, job);
  const status = useLocalStatus();
  const platform = desktopBridge()?.platform;
  const downloading = !!status && downloadBusy(status.download);
  const get = (repo: string, file?: string) => void getAndStart(repo, file, engine).then((r) => r && onError(r.started ? t("download.startFailed", { error: r.error }) : r.error));

  if (search.status === "idle") return null;
  if (search.status === "searching") return <p className="shimmer-text px-1.5 py-2 text-xs text-muted">{t("search.searching")}</p>;
  if (search.status === "failed") return <p className="px-1.5 py-2 text-sm text-danger">{t("search.failed", { error: search.error })}</p>;
  if (!search.results.length) return <p className="px-1.5 py-2 text-xs text-muted">{job === "chat" ? t("search.empty", { query: search.query }) : t("search.emptyJob", { query: search.query })}</p>;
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
 * Settings → Models → On this computer, in NeuralGTR Desktop only (docs/product/local-models.md): what this
 * computer has, your models (start, stop, faster replies, remove) and when an unused one is unloaded, models Ollama or
 * LM Studio already have here, models recommended for it, a Hugging Face search that downloads the right size in one
 * click (any model, with a warning when it may not fit), a GGUF file or a link.
 */
export function LocalModelsSettings({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("localModels");
  const status = useLocalStatus(onChanged);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("");
  const [engine, setEngine] = useState<Engine>("llama");
  const [job, setJob] = useState<SearchJob>("chat");
  /** The model being tried in its row. */
  const [trying, setTrying] = useState<string | null>(null);
  /** The editor of one's own model, open on these fields; `id` when it changes one that is here. */
  const [editing, setEditing] = useState<{ id?: string; draft: CustomDraft } | null>(null);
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
      {editing && status && <LocalCustomEditor id={editing.id} draft={editing.draft} status={status} onClose={() => setEditing(null)} />}
      <div className="flex flex-col gap-3">
        <p className="text-sm leading-5 text-muted">{t("intro")}</p>
        {status && <HardwareCard hw={status.hardware} />}
        {status?.engines && <EngineCard engines={status.engines} disabled={!!busy || downloading} act={(channel, name) => void act(`engine:${name}`, channel, { name })} />}
        {status && !status.server && (
          <p className="rounded-2xl border border-border px-4 py-3 text-sm leading-5 text-muted">
            {t("server.missing")} {platform === "darwin" ? t.rich("server.mac", { code }) : platform === "win32" ? t.rich("server.windows", { code }) : t.rich("server.linux", { code })}
          </p>
        )}
        {status && <LocalSetupCard status={status} disabled={!!busy || downloading} />}
        {status && <DownloadPanel download={status.download} />}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>

      <section className="flex flex-col gap-2">
        <h3 className={sectionTitle}>{t("installed.title")}</h3>
        {status?.models.some((m) => m.jobs.includes("chat")) && (
          <div className="flex flex-wrap gap-2 pb-1">
            <button type="button" onClick={() => setEditing({ draft: { name: "", base: null, wants: null, system: "", options: {}, adapter: null, scale: 1 } })} className={quietBtn}>
              <PlusIcon size={14} /> {t("custom.create")}
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => void run("custom", async () => void ((draft: CustomDraft | null) => draft && setEditing({ draft }))(await desktopCall<CustomDraft | null>("local-models:custom-open")))}
              className={quietBtn}
            >
              <FolderIcon size={14} /> {t("custom.open")}
            </button>
          </div>
        )}
        {status?.models.length ? (
          <ul className={`${card} flex flex-col divide-y divide-border overflow-hidden`}>
            {status.models.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <BrandTile maker={makerFromName(m.repo ?? m.name)} name={m.name} />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-sm font-medium" title={m.path}>
                    {m.name}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    {m.custom && <span className="rounded-full bg-hover px-2 py-0.5 text-[11px] font-medium text-foreground">{t("custom.badge")}</span>}
                    {m.custom && <span>{t("custom.on", { name: m.custom.baseName })}</span>}
                    <span className={m.custom ? "hidden" : ""}>{m.quant ? t("sizeQuant", { quant: m.quant, size: gbOf(m.size) }) : t("size", { size: gbOf(m.size) })}</span>
                    {/* A model that only speaks or listens has no chat to read. */}
                    {m.jobs.some((j) => j !== "speak" && j !== "listen") && <span title={t("installed.contextTip")}>{t("installed.context", { tokens: Math.round(m.context / 1024) })}</span>}
                    {m.app && <span>{t("installed.from", { app: m.app })}</span>}
                    {m.jobs.map((j) => j !== "chat" && !m.jobs.includes("chat") && <JobBadge key={j} job={j} />)}
                    {m.jobs.includes("chat") && m.jobs.includes("listen") && <span title={t("installed.jobTip", { job: "listen" })}>{t("installed.hears")}</span>}
                    {(status.settings.speakWith === m.id || status.settings.listenWith === m.id) && <span>{t("installed.inUse")}</span>}
                    {m.running ? <RunState model={m} /> : m.fit.level !== "fits" && <FitNote fit={m.fit} platform={platform} compact />}
                  </p>
                  {m.custom && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 text-xs text-muted">
                      <button
                        type="button"
                        onClick={() => setEditing({ id: m.id, draft: { name: m.name, wants: null, ...m.custom! } })}
                        className="min-h-7 underline-offset-2 hover:text-foreground hover:underline"
                      >
                        {t("custom.edit")}
                      </button>
                      <button type="button" title={t("custom.shareTip")} disabled={!!busy} onClick={() => void act(m.id, "local-models:custom-share", { id: m.id })} className="min-h-7 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40">
                        {t("custom.share")}
                      </button>
                    </div>
                  )}
                  {/* The rest belongs to the model it runs on, and is set there. */}
                  <div className={m.custom ? "hidden" : "mt-1 flex flex-wrap items-center gap-x-4 text-xs text-muted"}>
                    {m.drafts && (
                      <label title={m.drafts === "predicts" ? t("installed.fastPredicts") : t("installed.fastRepeats")} className="inline-flex min-h-7 cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={!m.slow} disabled={!!busy} onChange={(e) => void act(m.id, "local-models:set-fast", { id: m.id, on: e.target.checked })} className="size-3.5 accent-current" />
                        {t("installed.fast")}
                      </label>
                    )}
                    {(m.images === "on" || m.images === "off") && (
                      <label title={t("installed.imagesTip")} className="inline-flex min-h-7 cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={m.images === "on"} disabled={!!busy} onChange={(e) => void act(m.id, "local-models:set-images", { id: m.id, on: e.target.checked })} className="size-3.5 accent-current" />
                        <span className="inline-flex items-center gap-1">
                          <ImageIcon size={12} /> {t("installed.images")}
                        </span>
                      </label>
                    )}
                    {m.images === "get" && (
                      <button type="button" title={t("installed.getImagesTip")} disabled={!!busy || downloading} onClick={() => void act(m.id, "local-models:get-images", { id: m.id })} className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-border px-2.5 font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-40">
                        <ImageIcon size={12} /> {t("installed.getImages")}
                      </button>
                    )}
                    {m.speed && (
                      <span title={t("installed.speedTip", { at: new Date(m.speed.at) })} className="tabular-nums">
                        {t("installed.speed", { read: m.speed.read, write: m.speed.write })}
                        {m.speed.engine && m.speed.engine !== "mlx" && status.engines?.engines.some((e) => e.installed) && ` ${t("installed.speedOn", { engine: m.speed.engine })}`}
                      </span>
                    )}
                    {/* What the same check measured on the other engines, so a GPU engine's difference shows. */}
                    {Object.entries(m.speeds ?? {})
                      .filter(([e]) => e !== m.speed?.engine && e !== "mlx")
                      .map(([e, s]) => (
                        <span key={e} className="tabular-nums">
                          {t("installed.speedOther", { engine: e, write: s.write })}
                        </span>
                      ))}
                    {/* The speed check writes a reply, which only a chat model can. */}
                    {m.jobs.includes("chat") && (
                      <button
                        type="button"
                        disabled={!!busy || (m.engine === "mlx" ? !status.mlx.installed : !status.server)}
                        onClick={() => void act(`${m.id}:speed`, "local-models:speed", { id: m.id })}
                        className="min-h-7 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40"
                      >
                        {busy === `${m.id}:speed` ? t("installed.checking") : m.speed ? t("installed.checkAgain") : t("installed.checkSpeed")}
                      </button>
                    )}
                  </div>
                </div>
                {/* On phones the buttons take a line of their own. */}
                <div className="ml-auto flex items-center gap-3">
                  {tryJob(m.jobs) && (
                    <button type="button" disabled={!status.server} aria-expanded={trying === m.id} onClick={() => setTrying(trying === m.id ? null : m.id)} className={quietBtn}>
                      {trying === m.id ? t("installed.tryClose") : t("installed.try")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!busy || (m.engine === "mlx" ? !status.mlx.installed : !status.server)}
                    onClick={() => void (m.running ? act(m.id, "local-models:stop", { id: m.id }) : run(m.id, () => startLocalModel(m.id)))}
                    className={m.running ? quietBtn : getBtn}
                  >
                    {busy === m.id ? "…" : m.running ? t("installed.stop") : t("installed.start")}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() =>
                      window.confirm(m.custom ? t("custom.confirmDelete", { name: m.name }) : m.shared ? t("installed.confirmDeleteShared", { name: m.name }) : m.managed ? t("installed.confirmDelete", { name: m.name }) : t("installed.confirmForget", { name: m.name })) &&
                      void act(m.id, "local-models:remove", { id: m.id })
                    }
                    aria-label={t("installed.remove", { name: m.name })}
                    title={t("installed.remove", { name: m.name })}
                    className="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger"
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
                {trying === m.id && <LocalModelTry job={tryJob(m.jobs)!} model={m} settings={status.settings} />}
              </li>
            ))}
          </ul>
        ) : (
          status && <p className="rounded-2xl border border-dashed border-border px-4 py-4 text-sm text-muted">{t("installed.empty")}</p>
        )}
        {!!status?.models.length && (
          <label className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <span className="flex min-w-0 flex-1 basis-56 flex-col">
              {t("installed.load")}
              <span className="text-xs leading-4 text-muted">{t("installed.loadHint")}</span>
            </span>
            <select
              value={status.settings.loadWhen}
              disabled={!!busy}
              onChange={(e) => void act("settings", "local-models:settings", { loadWhen: e.target.value })}
              className="min-h-9 max-w-full rounded-full border border-border bg-background px-3 text-sm"
            >
              {LOAD_WHEN.map((v) => (
                <option key={v} value={v}>
                  {t("installed.loadWhen", { when: v })}
                </option>
              ))}
            </select>
          </label>
        )}
        {!!status?.models.length && status.settings.loadWhen !== "message" && (
          <label className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <span className="flex min-w-0 flex-1 basis-56 flex-col">
              {t("installed.loadPlace")}
              <span className="text-xs leading-4 text-muted">{t("installed.loadPlaceHint")}</span>
            </span>
            <select
              value={status.settings.loadIn}
              disabled={!!busy}
              onChange={(e) => void act("settings", "local-models:settings", { loadIn: e.target.value })}
              className="min-h-9 max-w-full rounded-full border border-border bg-background px-3 text-sm"
            >
              {LOAD_IN.map((v) => (
                <option key={v} value={v}>
                  {t("installed.loadIn", { place: v })}
                </option>
              ))}
            </select>
          </label>
        )}
        {!!status?.models.length && (
          <label className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <span className="flex min-w-0 flex-col">
              {t("installed.idle")}
              <span className="text-xs leading-4 text-muted">{t("installed.idleHint")}</span>
            </span>
            <select
              value={status.settings.idleMinutes}
              disabled={!!busy}
              onChange={(e) => void act("settings", "local-models:settings", { idleMinutes: Number(e.target.value) })}
              className="min-h-9 rounded-full border border-border bg-background px-3 text-sm"
            >
              {[5, 15, 30, 60, 0].map((n) => (
                <option key={n} value={n}>
                  {t("installed.idleAfter", { minutes: n })}
                </option>
              ))}
            </select>
          </label>
        )}
        {!!status?.models.length && (
          <label className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <span className="flex min-w-0 flex-col">
              {t("installed.contextSetting")}
              <span className="text-xs leading-4 text-muted">{t("installed.contextSettingHint")}</span>
            </span>
            <select
              value={status.settings.context}
              disabled={!!busy}
              onChange={(e) => void act("settings", "local-models:settings", { context: Number(e.target.value) })}
              className="min-h-9 rounded-full border border-border bg-background px-3 text-sm"
            >
              {[0, 8192, 16_384, 32_768, 65_536, 131_072, 262_144].map((n) => (
                <option key={n} value={n}>
                  {t("installed.contextChoice", { tokens: n / 1024 })}
                </option>
              ))}
            </select>
          </label>
        )}
        {status?.models.some((m) => m.engine === "mlx") && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <label htmlFor="mlx-cache" className="flex min-w-0 flex-1 basis-64 flex-col">
              {t("cache.title")}
              <span className="text-xs leading-4 text-muted">{t("cache.hint")}</span>
            </label>
            <span className="flex flex-wrap items-center gap-2">
              {status.cache.size > 0 && (
                <button type="button" disabled={!!busy} onClick={() => void act("settings", "local-models:clear-cache")} className={quietBtn}>
                  {t("cache.clear", { size: status.cache.size / 1e9 })}
                </button>
              )}
              <select
                id="mlx-cache"
                value={status.cache.gb}
                disabled={!!busy}
                onChange={(e) => void act("settings", "local-models:settings", { cacheGb: Number(e.target.value) })}
                className="min-h-9 rounded-full border border-border bg-background px-3 text-sm"
              >
                {[0, 5, 10, 20].map((n) => (
                  <option key={n} value={n}>
                    {t("cache.choice", { gb: n })}
                  </option>
                ))}
              </select>
            </span>
          </div>
        )}
        {status && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
            <span className="flex min-w-0 flex-col">
              {t("installed.folder")}
              <span className="text-xs leading-4 text-muted">{t("installed.folderHint")}</span>
              <span className="mt-1 break-all font-mono text-xs leading-4" title={status.folder.path}>
                {status.folder.path}
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              <button type="button" disabled={!!busy || downloading} onClick={() => void act("folder", "local-models:choose-folder")} className={quietBtn}>
                {t("installed.folderChange")}
              </button>
              <button type="button" onClick={() => void run("show-folder", () => desktopCall("local-models:show-folder"))} className={quietBtn}>
                {t("installed.folderShow")}
              </button>
              {status.folder.custom && (
                <button type="button" disabled={!!busy || downloading} onClick={() => void act("folder", "local-models:default-folder")} className={quietBtn}>
                  {t("installed.folderDefault")}
                </button>
              )}
            </span>
          </div>
        )}
      </section>

      {status && <AnywhereSettings hasModels={status.models.some((m) => m.offered)} />}
      {status && <LocalApiSettings />}

      {!!status?.found.length && (
        <section className="flex flex-col gap-2">
          <h3 className={sectionTitle}>{t("found.title")}</h3>
          <p className="text-xs leading-4 text-muted">{t("found.hint")}</p>
          <ul className={`${card} flex max-h-80 flex-col divide-y divide-border overflow-y-auto`}>
            {status.found.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-3">
                <BrandTile maker={makerFromName(f.name)} name={f.name} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={f.name}>
                    {f.name}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span>{t("size", { size: gbOf(f.size) })}</span>
                    <span>{f.engine === "mlx" ? t("found.mlx", { app: f.app }) : t("installed.from", { app: f.app })}</span>
                    {f.fit.level !== "fits" && <FitNote fit={f.fit} platform={platform} compact />}
                  </p>
                </div>
                <button type="button" disabled={!!busy || (f.engine === "mlx" && !status.mlx.installed)} onClick={() => void run(f.id, () => addFound(f.id))} aria-label={t("found.useName", { name: f.name })} className={getBtn}>
                  {busy === f.id ? "…" : t("found.use")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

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
                    <span>{t("suggested.download", { size: gbOf(s.size) })}</span>
                    <ModelFacts suggestion={s} />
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

      {status && <Specialists status={status} downloading={downloading} get={get} />}

      <section className="flex flex-col gap-2">
        <h3 className={sectionTitle}>{t("search.title")}</h3>
        {status?.mlx.available && (
          <div role="group" aria-label={t("mlx.format")} className="flex gap-1 self-start rounded-full bg-surface p-1">
            {(["llama", "mlx"] as const).map((e) => (
              <button key={e} type="button" aria-pressed={engine === e} onClick={() => setEngine(e)} className={`min-h-8 rounded-full px-3.5 text-xs font-medium ${engine === e ? "bg-background shadow-soft" : "text-muted"}`}>
                {e === "mlx" ? t("mlx.mlx") : t("mlx.gguf")}
              </button>
            ))}
          </div>
        )}
        {engine === "mlx" && status && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface px-4 py-3">
            <p className="min-w-0 flex-1 basis-56 text-xs leading-4 text-muted">
              {t("mlx.about")} {status.mlx.installed ? t("mlx.installed") : status.mlx.outdated ? t("mlx.outdated") : t("mlx.missing")}
            </p>
            <button
              type="button"
              disabled={!!busy || downloading}
              onClick={() => (status.mlx.installed ? window.confirm(t("mlx.confirmRemove")) && void act("mlx", "local-models:remove-mlx") : void act("mlx", "local-models:install-mlx"))}
              className={quietBtn}
            >
              {status.mlx.installed ? t("mlx.remove") : status.mlx.outdated ? t("mlx.update") : t("mlx.install")}
            </button>
          </div>
        )}
        {/* MLX's server only runs chat models. */}
        {engine === "llama" && (
          <div role="group" aria-label={t("search.job")} className="flex flex-wrap gap-1.5">
            {(["chat", "speak", "listen", "embed"] as const).map((j) => (
              <button key={j} type="button" aria-pressed={job === j} onClick={() => setJob(j)} className={`min-h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${job === j ? "border-transparent bg-foreground text-background" : "border-border text-muted hover:bg-hover"}`}>
                {t("search.jobs", { job: j })}
              </button>
            ))}
          </div>
        )}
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
        {/* A search of its own per format, so results of the other one never show under it. */}
        <ModelSearchResults key={`${engine}:${job}`} engine={engine} job={engine === "llama" ? job : "chat"} query={query} onError={setError} />
      </section>

      {status && <LocalImport platform={platform} />}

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
