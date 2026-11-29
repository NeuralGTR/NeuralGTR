"use client";

import { useEffect, useRef, useState } from "react";

import { BoltIcon, CheckIcon, ChevronDownIcon, ImageIcon, VideoIcon, LogoMark, PlusIcon } from "@/components/ui/icons";
import { hasMakerLogo, hasProviderLogo, MakerLogo, ProviderLogo } from "@/components/ui/provider-logos";
import { chatWindow, type ModelInfo } from "@/lib/chat/api-client";
import { priceLabel } from "@/lib/models/catalog";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { isLocalModel } from "@/lib/models/model-choice";
import { customModelId, type ModelOptions } from "@/lib/models/model-options";
import { bestFor, isFast, modelCard, rankedFor, rankedStrengths, STRENGTHS, type Strength } from "@/lib/models/model-strengths";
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
  /** In a chat: show the chat window of our hosted models (NEURALGTR_CHAT_CONTEXT); Code shows the whole one. */
  forChat?: boolean;
}

/** Above this many models a filter box appears (providers like OpenRouter list hundreds). */
const FILTER_FROM = 12;

/** 131072 -> "131K", for the row's context size. */
export function shortTokens(n: number): string {
  return n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
}

const tag = "rounded-md bg-surface px-1.5 py-px text-[10.5px] leading-4 font-medium text-muted";
const heading = "flex items-baseline justify-between gap-2 px-2.5 pt-3 pb-1";
const headingText = "label text-[11px] font-medium text-muted";
// "Best for …": the one thing on a row that stands out.
const best = "inline-flex items-center rounded-full bg-foreground px-2 py-px text-[10.5px] leading-4 font-medium text-background";

/** A model's little square: the GTR mark for our own models, the provider's logo for the user's own, the maker's logo for hosted open models, a letter otherwise. */
function Avatar({ m, provider }: { m: ModelInfo; provider?: ProviderInfo }) {
  if (modelFamily(m) === "gtr")
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
        <LogoMark size={16} />
      </span>
    );
  if (provider && hasProviderLogo(provider.kind))
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border">
        <ProviderLogo kind={provider.kind} size={16} />
      </span>
    );
  const maker = modelCard(m)?.maker;
  if (!provider && maker && hasMakerLogo(maker))
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border" title={`Made by ${maker}`}>
        <MakerLogo maker={maker} size={18} />
      </span>
    );
  const letter = (provider?.label ?? modelCard(m)?.maker ?? modelName(m.id)).replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase() || "?";
  return <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-[13px] font-semibold text-muted">{letter}</span>;
}

/**
 * The model menu in the composer toolbar, opening upward, in sections, local first (docs/product/web.md#model-picker):
 * On this computer (models running in NeuralGTR Desktop), Your own models (the user's providers, and a button that
 * opens Settings → Models, where the warning about third-party providers sits), Hosted open models (made by others,
 * run on NeuralGTR's servers), and GTR Family (GTR FT and GTR models, research ones last). A row shows the model's name and maker, one line on
 * what it is good at, "Best for chat / coding / vision" on the model on offer that ranks highest, and a quiet line of
 * facts: its tags (lib/models/model-tags.ts), images, fast, context (lib/models/model-strengths.ts). The Chat / Coding /
 * Vision chips rank the models for one use instead. Picking a research model asks first, so nobody ends up on one by accident.
 */
export function ModelPicker({ models, value, online, onChange, options = {}, onCustom, onConnect, placement = "up", forChat = false }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [focus, setFocus] = useState<Strength | null>(null);
  const inDesktop = useDesktopBridge();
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

  // Chats fit history into the chat window of our hosted models; Code uses the whole window.
  const windowOf = (m: ModelInfo) => (forChat ? chatWindow(m) : m.context_length);
  const nameOf = (id: string) => options[id]?.alias ?? modelCard({ id })?.title ?? modelName(id);
  const q = filter.trim().toLowerCase();
  const shown = q ? models.filter((m) => `${m.id} ${nameOf(m.id)} ${m.provider?.label ?? ""}`.toLowerCase().includes(q)) : models;
  const own = shown.filter((m) => !m.provider);
  const gtr = own.filter((m) => modelFamily(m) === "gtr");
  // GTR FT models first (the everyday ones), then GTR from scratch, research models last.
  const family = [...gtr.filter((m) => !m.research && isGtrFineTune(m)), ...gtr.filter((m) => !m.research && !isGtrFineTune(m)), ...gtr.filter((m) => m.research)];
  const served = own.filter((m) => modelFamily(m) !== "gtr");
  // Models running on this computer (NeuralGTR Desktop) come first: local first, nothing leaves the computer.
  const local = shown.filter(isLocalModel);
  // The user's own providers, one group each, in the order they were added.
  const groups = [...new Map(shown.filter((m) => m.provider && !isLocalModel(m)).map((m) => [m.provider!.id, m.provider!])).values()].map((p) => ({
    provider: p,
    models: shown.filter((m) => m.provider?.id === p.id),
  }));
  // Every provider the list shows, for "use the typed id with …" (filtering doesn't hide them).
  const providers = [...new Map(models.filter((m) => m.provider).map((m) => [m.provider!.id, m.provider!])).values()];
  const typed = filter.trim();
  const custom = onCustom && typed ? providers.map((p) => ({ provider: p, id: customModelId(p.id, typed) })).filter((c) => c.id && !models.some((m) => m.id === c.id)) : [];
  const current = models.find((m) => m.id === value);
  const tops = bestFor(models);
  const uses = rankedStrengths(models);
  const ranked = focus ? rankedFor(shown, focus) : [];
  // Online with no list yet: the first model list is still on its way.
  const loading = online && models.length === 0;
  const label = loading ? "Loading models" : online || current?.provider ? (value ? nameOf(value) : "Pick a model") : "Offline";
  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setConfirm(null);
  };

  const row = (m: ModelInfo) => {
    const card = modelCard(m);
    const top = tops.get(m.id);
    // The quiet facts line: the plain tags that say something (the usual "No content filter" and "Not fine-tuned" go to the
    // tooltip), then the context size.
    const tags = modelTags(m);
    const facts = [
      ...tags.filter((t) => t.label !== "No content filter" && t.label !== "Not fine-tuned"),
      ...(windowOf(m) ? [{ label: shortTokens(windowOf(m)!), note: `Remembers about ${windowOf(m)!.toLocaleString()} tokens of ${forChat ? "a chat" : "a session"}` }] : []),
      // External models: the provider's price, from the model catalog (lib/models/catalog.ts).
      ...(m.pricing ? [priceLabel(m.pricing)] : []),
    ];
    const allTags = tags.map((t) => `${t.label}: ${t.note}`).join("\n");
    return (
      <li key={m.id}>
        <button
          type="button"
          role="option"
          aria-selected={m.id === value}
          onClick={() => (m.research && m.id !== value ? setConfirm(m.id) : pick(m.id))}
          className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-hover aria-selected:bg-hover"
        >
          <Avatar m={m} provider={m.provider} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate text-sm font-medium" title={m.id}>
                {nameOf(m.id)}
              </span>
              {m.research && <span className={tag}>Research</span>}
              {top && (
                <span className={best} title="Ranks highest of the models on offer, from its maker's published benchmarks">
                  Best for {top.join(" & ")}
                </span>
              )}
            </span>
            {(card || m.provider) && (
              <span className="truncate text-xs text-muted">{card ? (m.provider ? `${card.blurb} · via ${m.provider.label}` : card.blurb) : `via ${m.provider!.label}`}</span>
            )}
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] leading-4 text-muted/80" title={allTags}>
              {m.vision && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title="Reads images you attach">
                  <ImageIcon size={12} /> Images
                </span>
              )}
              {m.video && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title="Watches videos you attach, up to 2 minutes">
                  <VideoIcon size={12} /> Video
                </span>
              )}
              {isFast(m) && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title="A mixture of experts: only part of the model runs per word, so it writes fast">
                  <BoltIcon size={12} /> Fast
                </span>
              )}
              {/* The facts wrap as one group with dots only between them, so a narrow row never starts with a lone dot. */}
              {facts.length > 0 && (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  {facts.map((f, i) => (
                    <span key={f.label} className="inline-flex items-center gap-1.5" title={f.note}>
                      {i > 0 && <span aria-hidden className="h-0.5 w-0.5 rounded-full bg-current" />}
                      {f.label}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </span>
          <span className="flex w-4 shrink-0 justify-center self-center">{m.id === value && <CheckIcon size={16} />}</span>
        </button>
        {confirm === m.id && (
          <div className="animate-fade-up mx-1 mb-1 rounded-xl bg-surface p-3 text-xs leading-5">
            <p>A research model: a few million parameters, made to test training, not to chat with. Its answers are mostly wrong.</p>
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
  };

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
        title={current?.research ? `${label} (research model)` : current?.provider ? `Model: ${label} (via ${current.provider.label})` : `Model: ${label}`}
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
        {/* Where the chat goes, always (docs/product/web.md#model-picker): this computer, the user's provider, or our servers. */}
        {current && (
          <span
            className={`label max-w-28 shrink-0 truncate rounded-full border border-border px-1.5 text-[11px] ${placement === "down" ? "font-normal text-muted" : ""}`}
          >
            {isLocalModel(current) ? "On this computer" : current.provider ? current.provider.label : "Hosted"}
          </span>
        )}
        <ChevronDownIcon size={14} className="shrink-0" />
      </button>
      {open && (
        <div
          className={`animate-fade-up absolute z-30 flex w-[min(24rem,calc(100%-1rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop ${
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
          {uses.length > 0 && (
            <div role="group" aria-label="Rank models for" className="m-2 mb-0 flex gap-0.5 rounded-full bg-surface p-0.5">
              {[{ id: null, label: "All" }, ...uses].map((s) => (
                <button
                  key={s.id ?? "all"}
                  type="button"
                  aria-pressed={focus === s.id}
                  onClick={() => setFocus(s.id)}
                  className="h-8 flex-1 rounded-full text-xs font-medium text-muted transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          <div className="overflow-y-auto p-1.5">
            {focus && (
              <section>
                <h3 className={heading} title="Ranked from each maker's published benchmarks; models we haven't ranked aren't listed">
                  <span className={headingText}>Best for {STRENGTHS.find((s) => s.id === focus)?.label.toLowerCase()}</span>
                  <span className="text-[11px] text-muted/70">best first</span>
                </h3>
                {ranked.length ? (
                  <ul role="listbox" aria-label={`Ranked for ${focus}`}>
                    {ranked.map(row)}
                  </ul>
                ) : (
                  <p className="px-3 py-3 text-sm text-muted">No model matches.</p>
                )}
              </section>
            )}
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
            {!focus && (local.length > 0 || (inDesktop && onConnect && !q)) && (
              <section>
                <h3 className={heading} title="Running in NeuralGTR Desktop on this computer. Nothing you send to these leaves it.">
                  <span className={headingText}>On this computer</span>
                  <span className="text-[11px] text-muted/70">private, offline</span>
                </h3>
                <ul role="listbox" aria-label="On this computer">
                  {local.map(row)}
                </ul>
                {!local.length && (
                  <div className="px-1 pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        // Settings → Models, where Local models lists, downloads and starts them.
                        onConnect!();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2 text-left transition-colors hover:bg-hover"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dashed border-border text-muted">
                        <PlusIcon size={16} />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">Run a model on this computer</span>
                        <span className="truncate text-xs text-muted">Free, private, works offline</span>
                      </span>
                    </button>
                  </div>
                )}
              </section>
            )}
            {!focus && (groups.length > 0 || (onConnect && !q)) && (
              <section>
                <h3 className={heading}>
                  <span className={headingText}>Your own models</span>
                  {groups.length > 0 && <span className="text-[11px] text-muted/70">with your keys</span>}
                </h3>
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
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dashed border-border text-muted">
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
            {!focus && family.length > 0 && (
              <section>
                <h3 className={heading} title="Our own models: GTR, and GTR FT, fine-tuned by NeuralGTR">
                  <span className={headingText}>GTR Family</span>
                  <span className="text-[11px] text-muted/70">made by NeuralGTR</span>
                </h3>
                <ul role="listbox" aria-label="GTR Family">
                  {family.map(row)}
                </ul>
              </section>
            )}
            {!focus && served.length > 0 && (
              <section>
                <h3 className={heading} title="Open models made by others, run as they are on NeuralGTR's own servers. Not GTR.">
                  <span className={headingText}>Hosted open models</span>
                  <span className="text-[11px] text-muted/70">on our servers</span>
                </h3>
                <ul role="listbox" aria-label="Hosted open models">
                  {served.map(row)}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
