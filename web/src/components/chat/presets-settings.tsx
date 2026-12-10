"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import type { ModelInfo } from "@/lib/chat/api-client";
import { effortChoices } from "@/lib/models/model-options";
import { modelTitle } from "@/lib/models/model-strengths";
import { cleanPresets, MAX_PRESET_INSTRUCTIONS, MAX_PRESET_NAME, MAX_PRESETS, type ModelPreset } from "@/lib/models/presets";
import { uuid } from "@/lib/secure-context";
import type { ChatSettings, KnowledgeBase } from "@/types/chat";

import { KnowledgeChoices } from "./knowledge-picker";
import { Group, input, secondaryBtn } from "./settings-controls";

interface PresetsSettingsProps {
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  models: ModelInfo[];
  bases: KnowledgeBase[];
}

/** "" leaves the composer's switch as it is; "on" and "off" set it when the preset is picked. */
type Switch = "" | "on" | "off";
const toSwitch = (v: boolean | undefined): Switch => (v === undefined ? "" : v ? "on" : "off");
const fromSwitch = (v: Switch) => (v === "" ? undefined : v === "on");
const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

/**
 * Settings → Models → Presets (docs/product/web.md#model-presets): saved models with a name, instructions, options,
 * knowledge bases and the Think and Search switches, listed first in the chat's model picker.
 */
export function PresetsSettings({ settings, onChange, models, bases }: PresetsSettingsProps) {
  const t = useTranslations("settings.models.presets");
  const presets = settings.presets ?? [];
  // The preset being edited (a new one has an id not in the list yet).
  const [draft, setDraft] = useState<ModelPreset | null>(null);
  const nameOf = (id: string) => modelTitle({ id }, settings.modelOptions[id]?.alias);
  const set = (patch: Partial<ModelPreset>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = () => {
    if (!draft) return;
    const exists = presets.some((p) => p.id === draft.id);
    const next = cleanPresets(exists ? presets.map((p) => (p.id === draft.id ? draft : p)) : [...presets, draft]);
    onChange({ ...settings, presets: next });
    setDraft(null);
  };
  const remove = (id: string) => {
    onChange({ ...settings, presets: presets.filter((p) => p.id !== id), ...(settings.preset === id ? { preset: undefined } : {}) });
    if (draft?.id === id) setDraft(null);
  };

  const valid = !!draft && draft.name.trim() !== "" && draft.model !== "";
  const effort = draft?.model ? effortChoices(draft.model) : [];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-5 text-muted">{t("intro")}</p>
      <Group>
        {presets.length === 0 && !draft && <p className="py-4 text-sm text-muted">{t("none")}</p>}
        {presets.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {presets.map((p) => (
              <li key={p.id} className="flex min-h-14 items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {models.some((m) => m.id === p.model) ? nameOf(p.model) : t("modelGone", { model: nameOf(p.model) })}
                  </span>
                </span>
                <button type="button" onClick={() => setDraft(p)} aria-label={t("edit", { name: p.name })} className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                  <EditIcon size={16} />
                </button>
                <button type="button" onClick={() => remove(p.id)} aria-label={t("delete", { name: p.name })} className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger">
                  <TrashIcon size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {!draft && (
          <div className="py-3">
            <button
              type="button"
              disabled={presets.length >= MAX_PRESETS || models.length === 0}
              onClick={() => setDraft({ id: uuid(), name: "", model: settings.model })}
              className={`${secondaryBtn} inline-flex items-center gap-1.5 disabled:opacity-50`}
            >
              <PlusIcon size={15} /> {t("new")}
            </button>
          </div>
        )}
      </Group>

      {draft && (
        <Group title={presets.some((p) => p.id === draft.id) ? t("editTitle") : t("newTitle")}>
          <div className="flex flex-col gap-3 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("name")}</span>
                <input autoFocus value={draft.name} maxLength={MAX_PRESET_NAME} onChange={(e) => set({ name: e.target.value })} placeholder={t("namePlaceholder")} className={input} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("model")}</span>
                <select value={draft.model} onChange={(e) => set({ model: e.target.value, reasoningEffort: undefined })} className={input}>
                  {!models.some((m) => m.id === draft.model) && <option value={draft.model}>{draft.model ? t("modelGone", { model: nameOf(draft.model) }) : t("chooseModel")}</option>}
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.provider ? t("modelVia", { model: nameOf(m.id), provider: m.provider.label }) : nameOf(m.id)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted">{t("instructions")}</span>
              <textarea
                value={draft.instructions ?? ""}
                maxLength={MAX_PRESET_INSTRUCTIONS}
                rows={5}
                onChange={(e) => set({ instructions: e.target.value || undefined })}
                placeholder={t("instructionsPlaceholder")}
                className={`${input} resize-y`}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("temperature")}</span>
                <input type="number" step={0.1} min={0} max={2} value={draft.temperature ?? ""} onChange={(e) => set({ temperature: num(e.target.value) })} placeholder={t("asTheModel")} className={input} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("maxTokens")}</span>
                <input type="number" min={16} max={128000} value={draft.maxTokens ?? ""} onChange={(e) => set({ maxTokens: num(e.target.value) })} placeholder={t("asTheModel")} className={input} />
              </label>
              {effort.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted">{t("effort")}</span>
                  <select value={draft.reasoningEffort ?? ""} onChange={(e) => set({ reasoningEffort: e.target.value || undefined })} className={input}>
                    <option value="">{t("asTheModel")}</option>
                    {effort.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("think")}</span>
                <select value={toSwitch(draft.think)} onChange={(e) => set({ think: fromSwitch(e.target.value as Switch) })} className={input}>
                  <option value="">{t("leaveAsIs")}</option>
                  <option value="on">{t("on")}</option>
                  <option value="off">{t("off")}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("search")}</span>
                <select value={toSwitch(draft.webSearch)} onChange={(e) => set({ webSearch: fromSwitch(e.target.value as Switch) })} className={input}>
                  <option value="">{t("leaveAsIs")}</option>
                  <option value="on">{t("searchOn")}</option>
                  <option value="off">{t("searchOff")}</option>
                </select>
              </label>
            </div>
            {bases.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted">{t("knowledge")}</span>
                <KnowledgeChoices bases={bases} chosen={draft.knowledge ?? []} onChange={(knowledge) => set({ knowledge })} />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setDraft(null)} className={secondaryBtn}>
                {t("cancel")}
              </button>
              <button type="button" disabled={!valid} onClick={save} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
                {t("save")}
              </button>
            </div>
          </div>
        </Group>
      )}
    </div>
  );
}
