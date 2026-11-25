"use client";

import { useEffect, useRef, useState } from "react";

import { CheckIcon, ChevronDownIcon } from "@/components/ui/icons";
import type { ModelInfo } from "@/lib/api-client";
import { customModelId, type ModelOptions } from "@/lib/model-options";
import { modelName } from "@/lib/providers";

interface ModelPickerProps {
  models: ModelInfo[];
  value: string;
  online: boolean;
  onChange: (id: string) => void;
  /** Per-model options: an alias replaces the id in the list. */
  options?: Record<string, ModelOptions>;
  /** A model id typed by hand for one of the user's providers (one it doesn't list). */
  onCustom?: (id: string) => void;
}

/** Above this many models a filter box appears (providers like OpenRouter list hundreds). */
const FILTER_FROM = 12;

/** "32,768-token context · reads images" under a model's name. */
function details(m: ModelInfo): string {
  return [m.context_length && `${m.context_length.toLocaleString()}-token context`, m.vision && "reads images"].filter(Boolean).join(" · ");
}

/**
 * The model menu in the composer toolbar, opening upward. Everyday models are listed first.
 * Research models (tiny ones for experiments, docs/web.md#research-models) and experimental ones
 * (open models NeuralGTR serves without fine-tuning them, docs/web.md#experimental-models) sit in
 * their own groups, and picking one asks first, so nobody ends up chatting with one by accident.
 */
export function ModelPicker({ models, value, online, onChange, options = {}, onCustom }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc closes the menu only (not also stopping a reply).
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const nameOf = (id: string) => options[id]?.alias ?? modelName(id);
  const q = filter.trim().toLowerCase();
  const shown = q ? models.filter((m) => `${m.id} ${nameOf(m.id)} ${m.provider?.label ?? ""}`.toLowerCase().includes(q)) : models;
  const everyday = shown.filter((m) => !m.research && !m.experimental && !m.provider);
  const experimental = shown.filter((m) => m.experimental && !m.provider);
  const research = shown.filter((m) => m.research && !m.provider);
  // The user's own providers, one group each, in the order they were added.
  const groups = [...new Map(shown.filter((m) => m.provider).map((m) => [m.provider!.id, m.provider!])).values()].map((p) => ({
    provider: p,
    models: shown.filter((m) => m.provider?.id === p.id),
  }));
  // Every provider the list shows, for "use the typed id with …" (filtering doesn't hide them).
  const providers = [...new Map(models.filter((m) => m.provider).map((m) => [m.provider!.id, m.provider!])).values()];
  const typed = filter.trim();
  const custom = onCustom && typed ? providers.map((p) => ({ provider: p, id: customModelId(p.id, typed) })).filter((c) => c.id && !models.some((m) => m.id === c.id)) : [];
  const current = models.find((m) => m.id === value);
  const label = online || current?.provider ? (value ? nameOf(value) : "Pick a model") : "Offline";
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setConfirm(null);
  };

  const row = (m: ModelInfo) => (
    <li key={m.id}>
      <button
        type="button"
        role="option"
        aria-selected={m.id === value}
        onClick={() => ((m.research || m.experimental) && m.id !== value ? setConfirm(m.id) : pick(m.id))}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-hover aria-selected:bg-accent-soft"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium" title={m.id}>
            {nameOf(m.id)}
          </span>
          {details(m) && <span className="text-xs text-muted">{details(m)}</span>}
        </span>
        {m.id === value && <CheckIcon size={16} className="text-accent-ink" />}
      </button>
      {confirm === m.id && (
        <div className="mx-1 mb-1 rounded-lg border border-border p-3 text-xs leading-5">
          {m.experimental ? (
            <p>
              <span className="font-medium">{m.id}</span> is experimental: an open model we run as it is, not fine-tuned by
              NeuralGTR. It isn&apos;t GTR, hasn&apos;t passed our release checks, and may handle charts, citations and other
              app features less reliably.
            </p>
          ) : (
            <p>
              <span className="font-medium">{m.id}</span> is a research model: a few million parameters, made to test training,
              not to chat with. Its answers are mostly wrong or nonsense.
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(null)} className="rounded-full px-3 py-1.5 text-muted hover:bg-hover">
              Cancel
            </button>
            <button type="button" onClick={() => pick(m.id)} className="rounded-full border border-border px-3 py-1.5 font-medium hover:bg-hover">
              Use it anyway
            </button>
          </div>
        </div>
      )}
    </li>
  );

  return (
    // The menu is placed against the composer (its nearest positioned box), so it fits on phones.
    <div ref={ref} className="shrink-0">
      <button
        type="button"
        onClick={() => {
          setConfirm(null);
          setOpen((v) => !v);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Model: ${label}`}
        title={current?.research ? `${label} (research model)` : current?.experimental ? `${label} (experimental, not fine-tuned by NeuralGTR)` : current?.provider ? `Model: ${label} (via ${current.provider.label})` : `Model: ${label}`}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${online ? (current?.research || current?.experimental ? "bg-muted" : "bg-accent") : "bg-danger"}`} aria-hidden />
        <span className="max-w-36 truncate @max-md:hidden">{label}</span>
        {current?.research && <span className="label shrink-0 rounded-full border border-border px-1.5 text-[11px] @max-md:hidden">Research</span>}
        {current?.experimental && <span className="label shrink-0 rounded-full border border-border px-1.5 text-[11px] @max-md:hidden">Experimental</span>}
        {current?.provider && (
          <span className="label max-w-24 shrink-0 truncate rounded-full border border-border px-1.5 text-[11px] @max-md:hidden">{current.provider.label}</span>
        )}
        <ChevronDownIcon size={14} className="shrink-0" />
      </button>
      {open && (
        <div className="animate-fade-up absolute right-2 bottom-full z-30 mb-1.5 max-h-[70vh] w-[min(18rem,calc(100%-1rem))] overflow-y-auto rounded-xl border border-border bg-background p-2 shadow-pop">
          <p className="label px-3 pt-1.5 pb-1 text-muted">Model</p>
          {(models.length > FILTER_FROM || (onCustom && providers.length > 0)) && (
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={onCustom && providers.length ? "Filter, or type any model id" : "Filter models"}
              aria-label="Filter models or type a model id"
              className="mx-1 mb-1.5 w-[calc(100%-0.5rem)] rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus:border-muted"
            />
          )}
          {models.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted">{online ? "The server has no model loaded." : "Model server is offline."}</p>
          )}
          {q && shown.length === 0 && !custom.length && <p className="px-3 py-2 text-sm text-muted">No model matches.</p>}
          {custom.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                onCustom!(c.id!);
                setFilter("");
                setOpen(false);
              }}
              className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-hover"
            >
              <span className="truncate text-sm font-medium">Use “{typed}”</span>
              <span className="text-xs text-muted">with {c.provider.label}, even if it isn&apos;t listed</span>
            </button>
          ))}
          <ul role="listbox" aria-label="Model">
            {everyday.map(row)}
          </ul>
          {groups.map((g) => (
            <div key={g.provider.id}>
              <div className="my-1.5 border-t border-border" />
              <p className="label px-3 pt-1 text-muted">{g.provider.label}</p>
              <p className="px-3 pb-1 text-xs leading-5 text-muted">Your own key. Chats with these go to {g.provider.label}.</p>
              <ul role="listbox" aria-label={`${g.provider.label} models`}>
                {g.models.map(row)}
              </ul>
            </div>
          ))}
          {experimental.length > 0 && (
            <>
              <div className="my-1.5 border-t border-border" />
              <p className="label px-3 pt-1 text-muted">Experimental</p>
              <p className="px-3 pb-1 text-xs leading-5 text-muted">Open models run as they are, not fine-tuned by NeuralGTR. Not GTR.</p>
              <ul role="listbox" aria-label="Experimental models">
                {experimental.map(row)}
              </ul>
            </>
          )}
          {research.length > 0 && (
            <>
              <div className="my-1.5 border-t border-border" />
              <p className="label px-3 pt-1 text-muted">Research models</p>
              <p className="px-3 pb-1 text-xs leading-5 text-muted">Tiny models for experiments. Not for everyday use.</p>
              <ul role="listbox" aria-label="Research models">
                {research.map(row)}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
