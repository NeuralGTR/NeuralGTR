"use client";

import { useEffect, useRef, useState } from "react";

import { CheckIcon, ChevronDownIcon, LogoMark, PlusIcon } from "@/components/ui/icons";
import { hasProviderLogo, ProviderLogo } from "@/components/ui/provider-logos";
import type { ModelInfo } from "@/lib/chat/api-client";
import { customModelId, type ModelOptions } from "@/lib/models/model-options";
import { isGtrFineTune, modelFamily, modelTags } from "@/lib/models/model-tags";
import { modelName, type ProviderInfo } from "@/lib/models/providers";

interface ModelPickerProps {
  models: ModelInfo[];
  value: string;
  online: boolean;
  onChange: (id: string) => void;
  /** Per-model options: an alias replaces the id in the list. */
  options?: Record<string, ModelOptions>;
  /** A model id typed by hand for one of the user's providers (one it doesn't list). */
  onCustom?: (id: string) => void;
  /** Opens Settings → Models to connect a provider with the user's own key. */
  onConnect?: () => void;
  /** "up" in the composer toolbar; "down" as the phone header's title (docs/product/web.md#phones). */
  placement?: "up" | "down";
}

/** Above this many models a filter box appears (providers like OpenRouter list hundreds). */
const FILTER_FROM = 12;

/** 131072 -> "131K", for the row's context size. */
export function shortTokens(n: number): string {
  return n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
}

const tag = "rounded-md bg-surface px-1.5 py-px text-[10.5px] leading-4 text-muted";
const heading = "label px-2.5 pt-2.5 pb-1 text-[11px] text-muted";

/** A model's little square: the GTR mark for our own models, the provider's logo for the user's own, a letter otherwise. */
function Avatar({ m, provider }: { m: ModelInfo; provider?: ProviderInfo }) {
  if (modelFamily(m) === "gtr")
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
        <LogoMark size={15} />
      </span>
    );
  if (provider && hasProviderLogo(provider.kind))
    return (
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border">
        <ProviderLogo kind={provider.kind} size={16} />
      </span>
    );
  const letter = (provider?.label ?? modelName(m.id)).replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase() || "?";
  return <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-[13px] font-semibold text-muted">{letter}</span>;
}

/**
 * The model menu in the composer toolbar, opening upward, in three sections (docs/product/web.md#model-picker):
 * GTR Family (GTR FT and GTR models, research ones last), Non-GTR models (open models our servers
 * run as they are), and Your own models (the user's providers, and a button that opens Settings →
 * Models, where the warning about third-party providers sits). Every row shows its tags
 * (lib/models/model-tags.ts) under the name. Picking a research or experimental model asks first, so nobody ends up on one by accident.
 */
export function ModelPicker({ models, value, online, onChange, options = {}, onCustom, onConnect, placement = "up" }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  // Room above the message box when the menu opened (on the start screen the box sits mid-page).
  const [room, setRoom] = useState(544);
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
  const own = shown.filter((m) => !m.provider);
  const gtr = own.filter((m) => modelFamily(m) === "gtr");
  // GTR FT models first (the everyday ones), then GTR from scratch, research models last.
  const family = [...gtr.filter((m) => !m.research && isGtrFineTune(m)), ...gtr.filter((m) => !m.research && !isGtrFineTune(m)), ...gtr.filter((m) => m.research)];
  const served = own.filter((m) => modelFamily(m) !== "gtr");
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
  // Online with no list yet: the first model list is still on its way.
  const loading = online && models.length === 0;
  const label = loading ? "Loading models" : online || current?.provider ? (value ? nameOf(value) : "Pick a model") : "Offline";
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
        className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-hover aria-selected:bg-hover"
      >
        <Avatar m={m} provider={m.provider} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-medium" title={m.id}>
              {nameOf(m.id)}
            </span>
            {m.context_length ? (
              <span className="shrink-0 text-[11px] text-muted" title={`${m.context_length.toLocaleString()}-token context`}>
                {shortTokens(m.context_length)}
              </span>
            ) : null}
          </span>
          <span className="flex flex-wrap gap-1">
            {m.research && <span className={tag}>Research</span>}
            {m.experimental && <span className={tag}>Experimental</span>}
            {m.vision && <span className={tag}>Images</span>}
            {modelTags(m).map((t) => (
              <span key={t.label} className={tag} title={t.note}>
                {t.label}
              </span>
            ))}
          </span>
        </span>
        <span className="flex w-4 shrink-0 justify-center">{m.id === value && <CheckIcon size={16} />}</span>
      </button>
      {confirm === m.id && (
        <div className="animate-fade-up mx-1 mb-1 rounded-xl bg-surface p-3 text-xs leading-5">
          {m.experimental ? (
            <p>
              An open model we run as it is. It isn&apos;t GTR, hasn&apos;t passed our release checks, and may handle charts, citations and other
              app features less reliably.
            </p>
          ) : (
            <p>A research model: a few million parameters, made to test training, not to chat with. Its answers are mostly wrong.</p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(null)} className="rounded-full px-3 py-1.5 text-muted hover:bg-hover">
              Cancel
            </button>
            <button type="button" onClick={() => pick(m.id)} className="rounded-full bg-foreground px-3 py-1.5 font-medium text-background hover:opacity-85">
              Use it anyway
            </button>
          </div>
        </div>
      )}
    </li>
  );

  return (
    // The menu is placed against the composer (its nearest positioned box), so it fits on phones.
    <div ref={ref} className={placement === "down" ? "flex min-w-0 justify-center" : "min-w-0"}>
      <button
        type="button"
        onClick={() => {
          setConfirm(null);
          if (placement === "down") {
            const bottom = ref.current?.getBoundingClientRect().bottom ?? 0;
            setRoom(Math.max(200, Math.min(544, window.innerHeight - bottom - 16)));
          } else {
            const box = ref.current?.closest("form") ?? ref.current;
            if (box) setRoom(Math.max(200, Math.min(544, box.getBoundingClientRect().top - 16)));
          }
          setOpen((v) => !v);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Model: ${label}`}
        title={current?.research ? `${label} (research model)` : current?.experimental ? `${label} (experimental, not fine-tuned by NeuralGTR)` : current?.provider ? `Model: ${label} (via ${current.provider.label})` : `Model: ${label}`}
        className={
          placement === "down"
            ? "mx-auto flex h-10 max-w-full min-w-0 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium transition-colors hover:bg-hover"
            : "flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
        }
      >
        {/* A dot only when something is wrong: the server is offline, or the list is still loading. */}
        {(loading || (!online && !current?.provider)) && (
          <span className={`h-2 w-2 shrink-0 rounded-full ${loading ? "animate-pulse bg-muted" : "bg-danger"}`} aria-hidden />
        )}
        <span className={`min-w-0 truncate ${placement === "down" ? "" : "max-w-32"} ${loading ? "shimmer-text" : ""}`}>{label}</span>
        {current?.provider && (
          <span className="label max-w-24 shrink-0 truncate rounded-full border border-border px-1.5 text-[11px] @max-3xl:hidden">{current.provider.label}</span>
        )}
        <ChevronDownIcon size={14} className="shrink-0" />
      </button>
      {open && (
        <div
          className={`animate-fade-up absolute z-30 flex w-[min(22rem,calc(100%-1rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop ${
            placement === "down" ? "inset-x-0 top-full mx-auto mt-1" : "right-2 bottom-full mb-1.5"
          }`}
          style={{ maxHeight: room }}
        >
          {(models.length > FILTER_FROM || (onCustom && providers.length > 0)) && (
            <div className="border-b border-border p-2">
              <input
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={onCustom && providers.length ? "Search, or type any model id" : "Search models"}
                aria-label="Filter models or type a model id"
                className="w-full rounded-lg bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted"
              />
            </div>
          )}
          <div className="overflow-y-auto p-1.5">
            {models.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted">{online ? <span className="shimmer-text">Loading models…</span> : "Model server is offline."}</p>
            )}
            {q && shown.length === 0 && !custom.length && <p className="px-3 py-3 text-sm text-muted">No model matches.</p>}
            {custom.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onCustom!(c.id!);
                  setFilter("");
                  setOpen(false);
                }}
                className="flex w-full flex-col rounded-xl px-2.5 py-2 text-left hover:bg-hover"
              >
                <span className="truncate text-sm font-medium">Use “{typed}”</span>
                <span className="text-xs text-muted">with {c.provider.label}, even if it isn&apos;t listed</span>
              </button>
            ))}
            {family.length > 0 && (
              <section>
                <h3 className={heading} title="Our own models: GTR, and GTR FT, fine-tuned by NeuralGTR">
                  GTR Family
                </h3>
                <ul role="listbox" aria-label="GTR Family">
                  {family.map(row)}
                </ul>
              </section>
            )}
            {served.length > 0 && (
              <section>
                <h3 className={heading} title="Open models made by others that our servers run as they are. Not GTR.">
                  Non-GTR models
                </h3>
                <ul role="listbox" aria-label="Non-GTR models">
                  {served.map(row)}
                </ul>
              </section>
            )}
            {(groups.length > 0 || (onConnect && !q)) && (
              <section>
                <h3 className={heading}>Your own models</h3>
                {groups.map((g) => (
                  <ul key={g.provider.id} role="listbox" aria-label={`${g.provider.label} models`}>
                    {g.models.map(row)}
                  </ul>
                ))}
                {onConnect && !q && (
                  <div className="px-1 pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onConnect();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2 text-left transition-colors hover:bg-hover"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted">
                        <PlusIcon size={16} />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">{groups.length ? "Connect another provider" : "Connect your own API key"}</span>
                        <span className="truncate text-xs text-muted">OpenAI, Anthropic, DeepSeek, Gemini, xAI, OpenRouter…</span>
                      </span>
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
