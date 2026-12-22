"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { CheckIcon, CloseIcon, DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { ADAPTER_SCALE, CUSTOM_OPTIONS, MAX_CUSTOM_NAME, MAX_CUSTOM_SYSTEM, OPTION_NAMES, cleanOptions, type AdapterInfo, type CustomDraft, type CustomOptions } from "@/lib/models/local-custom";
import { downloadBusy, getAndStart, type LocalStatus } from "@/lib/models/local-models";

import { input, secondaryBtn } from "./settings-controls";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const label = "text-sm font-medium";
const primary = "rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85 disabled:opacity-40";

/**
 * Makes or changes one of the user's own local models (docs/product/local-models.md#your-own-models): a base on this
 * computer, instructions, an adapter and settings. `id` names the model being changed; `draft` fills the fields.
 */
export function LocalCustomEditor({ id, draft, status, onClose }: { id?: string; draft: CustomDraft; status: LocalStatus; onClose: () => void }) {
  const t = useTranslations("localModels.custom");
  const format = useFormatter();
  const field = useId();
  const [name, setName] = useState(draft.name);
  const [base, setBase] = useState(draft.base ?? "");
  const [system, setSystem] = useState(draft.system);
  const [adapter, setAdapter] = useState<AdapterInfo | null>(draft.adapter);
  const [scale, setScale] = useState(draft.scale);
  /** As typed, so an unfinished number isn't changed under the cursor. */
  const [options, setOptions] = useState<Partial<Record<keyof CustomOptions, string>>>(() => Object.fromEntries(Object.entries(draft.options).map(([k, v]) => [k, String(v)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bases = status.models.filter((m) => !m.custom && m.jobs.includes("chat"));
  // A shared model's base, once it has been downloaded from here.
  const wanted = draft.wants && !draft.base ? draft.wants : null;
  const arrived = wanted?.repo ? bases.find((m) => m.repo === wanted.repo) : undefined;
  const chosen = bases.find((m) => m.id === (base || arrived?.id));
  const numbers = cleanOptions(Object.fromEntries(OPTION_NAMES.filter((k) => options[k]?.trim()).map((k) => [k, Number(options[k])])));

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      // An adapter already saved with the model has no token: leaving it out keeps it.
      const change = adapter?.token ? { adapter: adapter.token } : adapter ? {} : { adapter: null };
      await desktopCall("local-models:custom-save", { ...(id ? { id } : {}), name, base: chosen!.id, system, options: numbers, scale, ...change });
      onClose();
    });

  return (
    <Modal open onClose={onClose} title={id ? t("editTitle", { name: draft.name }) : t("create")} className="w-[min(40rem,calc(100vw-1.5rem))]">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 pt-1 pb-5">
          <p className="text-sm leading-5 text-muted">{t("intro")}</p>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${field}-name`} className={label}>
              {t("name")}
            </label>
            <input id={`${field}-name`} data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_CUSTOM_NAME} placeholder={t("namePlaceholder")} className={input} />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${field}-base`} className={label}>
              {t("base")}
            </label>
            <select id={`${field}-base`} value={chosen?.id ?? ""} onChange={(e) => setBase(e.target.value)} className={input}>
              <option value="" disabled>
                {t("basePick")}
              </option>
              {bases.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.quant ? `${m.name} (${m.quant})` : m.name}
                </option>
              ))}
            </select>
            {wanted && !chosen && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface px-3.5 py-3 text-sm">
                <p className="min-w-0 flex-1 basis-56">{downloadBusy(status.download) ? t("baseGetting") : t("baseMissing", { name: wanted.name })}</p>
                {wanted.repo && !downloadBusy(status.download) && (
                  <button type="button" onClick={() => void getAndStart(wanted.repo!).then((r) => r && setError(r.error))} className={`${secondaryBtn} inline-flex items-center gap-1.5`}>
                    <DownloadIcon size={14} /> {t("baseGet", { name: wanted.name })}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${field}-system`} className={label}>
              {t("system")}
            </label>
            <textarea id={`${field}-system`} value={system} onChange={(e) => setSystem(e.target.value)} rows={6} maxLength={MAX_CUSTOM_SYSTEM} placeholder={t("systemPlaceholder")} className={`${input} resize-y leading-6`} />
          </div>

          <div className="flex flex-col gap-2">
            <div>
              <p className={label}>{t("adapter")}</p>
              <p className="text-[13px] leading-5 text-muted">{t("adapterHint")}</p>
            </div>
            {adapter ? (
              <div className="flex flex-col gap-3 rounded-xl border border-border px-3.5 py-3">
                <div className="flex items-center gap-2 text-sm">
                  <CheckIcon size={14} className="shrink-0 text-emerald-600" />
                  <span className="min-w-0 flex-1 truncate" title={adapter.name}>
                    {adapter.name}
                  </span>
                  <button type="button" onClick={() => setAdapter(null)} aria-label={t("adapterRemove")} title={t("adapterRemove")} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                    <CloseIcon size={14} />
                  </button>
                </div>
                <label className="flex items-center gap-3 text-sm">
                  {t("strength")}
                  <input type="range" {...ADAPTER_SCALE} value={scale} onChange={(e) => setScale(Number(e.target.value))} className="min-w-0 flex-1 accent-current" />
                  <span className="w-8 text-right tabular-nums">{format.number(scale, { maximumFractionDigits: 1 })}</span>
                </label>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(async () => void ((a: AdapterInfo | null) => a && setAdapter(a))(await desktopCall<AdapterInfo | null>("local-models:custom-adapter")))}
                className={`${secondaryBtn} inline-flex items-center gap-1.5 self-start`}
              >
                <PlusIcon size={14} /> {t("adapterChoose")}
              </button>
            )}
          </div>

          <details open={Object.keys(draft.options).length > 0}>
            <summary className={`${label} min-h-9 cursor-pointer py-1.5`}>{t("settings")}</summary>
            <p className="pb-3 text-[13px] leading-5 text-muted">{t("settingsHint")}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {OPTION_NAMES.map((k) => {
                const { min, max, step } = CUSTOM_OPTIONS[k];
                return (
                  <label key={k} className="flex min-w-0 flex-col justify-end gap-1 text-[13px]">
                    {t("option", { option: k })}
                    <input type="number" inputMode="decimal" min={min} max={max} step={step === 1 ? 1 : "any"} value={options[k] ?? ""} onChange={(e) => setOptions((o) => ({ ...o, [k]: e.target.value }))} placeholder={t("range", { min, max })} className={input} />
                  </label>
                );
              })}
            </div>
          </details>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <button type="button" onClick={onClose} className={secondaryBtn}>
            {t("cancel")}
          </button>
          <button type="submit" disabled={busy || !name.trim() || !chosen || !numbers} className={primary}>
            {id ? t("save") : t("createDone")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
