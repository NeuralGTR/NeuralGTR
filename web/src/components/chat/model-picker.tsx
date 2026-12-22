"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { BoltIcon, CheckIcon, ChevronDownIcon, ImageIcon, KeyIcon, MonitorIcon, ShuffleIcon, VideoIcon } from "@/components/ui/icons";
import { chatWindow, type ModelInfo } from "@/lib/chat/api-client";
import { priceLabel, shortTokens } from "@/lib/models/catalog";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { takeStartedModel } from "@/lib/models/local-models";
import { isLocalModel } from "@/lib/models/model-choice";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { customModelId, type ModelOptions } from "@/lib/models/model-options";
import type { ModelPreset } from "@/lib/models/presets";
import { bestFor, isFast, modelCard, modelTitle, rankedFor, rankedStrengths, type Strength } from "@/lib/models/model-strengths";
import { isGtrFineTune, modelFamily, modelTags } from "@/lib/models/model-tags";

import { LocalOffer } from "./local-model-offer";

interface ModelPickerProps {
  models: ModelInfo[];
  value: string;
  online: boolean;
  onChange: (id: string) => void;
  /** Per-model options: an alias replaces the id in the list. */
  options?: Record<string, ModelOptions>;
  /** A model id typed by hand for one of the user's providers (one it doesn't list). */
  onCustom?: (id: string) => void;
  /** Opens Settings → Models: this computer's models ("local", desktop app), the user's computers ("computers", a browser) or their own providers. */
  onConnect?: (where?: "local" | "computers" | "providers") => void;
  /**
   * "up" in the composer toolbar; "down" as the phone header's title (docs/product/web.md#phones);
   * "reply" is the icon button under a reply that asks another model for it (docs/product/web.md#try-with-another-model); its menu takes the side with more room.
   */
  placement?: "up" | "down" | "reply";
  /** In a chat: show the chat window of our hosted models (NEURALGTR_CHAT_CONTEXT); Code shows the whole one. */
  forChat?: boolean;
  /** The page says right beside the box where the messages go: the button drops that label when its form is narrow. */
  placeSaid?: boolean;
  /** Chats: the user's model presets (lib/models/presets.ts), listed first, and the picked one's id. */
  presets?: ModelPreset[];
  preset?: string;
  onPreset?: (id: string) => void;
}

/** Above this many models a filter box appears (providers like OpenRouter list hundreds). */
const FILTER_FROM = 12;

const tag = "rounded-md bg-surface px-1.5 py-px text-[10.5px] leading-4 font-medium text-muted";
const heading = "flex items-baseline justify-between gap-2 px-2.5 pt-3 pb-1";
const headingText = "label text-[11px] font-medium text-muted";
// "Best for …": the one thing on a row that stands out.
const footerBtn =
  "flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-surface px-2.5 text-[13px] font-medium text-foreground/85 transition-colors hover:bg-hover hover:text-foreground";
const best = "inline-flex items-center rounded-full bg-foreground px-2 py-px text-[10.5px] leading-4 font-medium text-background";

/**
 * The model menu in the composer toolbar, opening upward, in sections, local first (docs/product/web.md#model-picker):
 * On this computer (models running in NeuralGTR Desktop), Local Anywhere (a browser: the models on the user's own computers), Your own models (the user's providers, and a button that
 * opens Settings → Models, where the warning about third-party providers sits), Hosted open models (made by others,
 * run on NeuralGTR's servers), and GTR Family (GTR FT and GTR models, research ones last). A row shows the model's name and maker, one line on
 * what it is good at, "Best for chat / coding / vision" on the model on offer that ranks highest, and a quiet line of
 * facts: its tags (lib/models/model-tags.ts), images, fast, context (lib/models/model-strengths.ts). The Chat / Coding /
 * Vision chips rank the models for one use instead. Picking a research model asks first, so nobody ends up on one by accident.
 */
export function ModelPicker({
  models,
  value,
  online,
  onChange,
  options = {},
  onCustom,
  onConnect,
  placement = "up",
  forChat = false,
  placeSaid = false,
  presets = [],
  preset,
  onPreset,
}: ModelPickerProps) {
  const tr = useTranslations("chat.modelPicker");
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [focus, setFocus] = useState<Strength | null>(null);
  const forReply = placement === "reply";
  // Under a reply the menu only lists models: getting or starting a local one changes the chat's model, so that stays in the main picker.
  const inDesktop = useDesktopBridge() && !forReply;
  // Room above the message box when the menu opened (on the start screen the box sits mid-page).
  const [room, setRoom] = useState(544);
  const [below, setBelow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // A local model the user just started (here, or in Settings) becomes the model once it runs. Only a picker that is on
  // screen takes it, so the chat's and Code's pickers don't both switch.
  useEffect(() => {
    if (forReply || !ref.current?.checkVisibility()) return;
    const started = takeStartedModel(models);
    if (started && started !== value) onChange(started);
  }, [models, value, onChange, forReply]);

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
  const nameOf = (id: string) => modelTitle({ id }, options[id]?.alias);
  const q = filter.trim().toLowerCase();
  const shown = q ? models.filter((m) => `${m.id} ${nameOf(m.id)} ${m.provider?.label ?? ""}`.toLowerCase().includes(q)) : models;
  // Presets whose model is listed, matched by their name or their model's.
  const shownPresets = presets.filter((p) => models.some((m) => m.id === p.model) && (!q || `${p.name} ${nameOf(p.model)}`.toLowerCase().includes(q)));
  const picked = presets.find((p) => p.id === preset);
  const own = shown.filter((m) => !m.provider);
  const gtr = own.filter((m) => modelFamily(m) === "gtr");
  // GTR FT models first (the everyday ones), then GTR from scratch, research models last.
  const family = [...gtr.filter((m) => !m.research && isGtrFineTune(m)), ...gtr.filter((m) => !m.research && !isGtrFineTune(m)), ...gtr.filter((m) => m.research)];
  const served = own.filter((m) => modelFamily(m) !== "gtr");
  // Models on this computer (NeuralGTR Desktop) come first: local first, nothing leaves the computer.
  const local = shown.filter(isLocalModel);
  // Models on the user's other computers (Local Anywhere, docs/product/local-anywhere.md).
  const away = shown.filter(isAnywhereModel);
  // The user's own providers, one group each, in the order they were added.
  const groups = [...new Map(shown.filter((m) => m.provider && !isLocalModel(m) && !isAnywhereModel(m)).map((m) => [m.provider!.id, m.provider!])).values()].map((p) => ({
    provider: p,
    models: shown.filter((m) => m.provider?.id === p.id),
  }));
  // Every provider the list shows, for "use the typed id with …" (filtering doesn't hide them).
  const providers = [...new Map(models.filter((m) => m.provider && !isAnywhereModel(m)).map((m) => [m.provider!.id, m.provider!])).values()];
  const typed = filter.trim();
  const custom = onCustom && typed ? providers.map((p) => ({ provider: p, id: customModelId(p.id, typed) })).filter((c) => c.id && !models.some((m) => m.id === c.id)) : [];
  const current = models.find((m) => m.id === value);
  const tops = bestFor(models);
  const uses = rankedStrengths(models);
  const ranked = focus ? rankedFor(shown, focus) : [];
  // Online with no list yet: the first model list is still on its way.
  const loading = online && models.length === 0;
  const label = loading ? "Loading models" : online || current?.provider ? (picked ? picked.name : value ? nameOf(value) : "Pick a model") : "Offline";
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
      ...tags.filter((t) => t.id !== "unfiltered" && t.id !== "notTuned"),
      ...(windowOf(m) ? [{ label: shortTokens(windowOf(m)!), note: tr("remembersAbout", { tokens: windowOf(m)!, where: forChat ? "chat" : "session" }) }] : []),
      // External models: the provider's price, from the model catalog (lib/models/catalog.ts).
      ...(m.pricing ? [priceLabel(m.pricing)] : []),
    ];
    const allTags = tags.map((t) => `${t.label}: ${t.note}`).join("\n");
    return (
      <li key={m.id}>
        <button
          type="button"
          role="option"
          aria-selected={m.id === value && !picked}
          onClick={() => (m.research && m.id !== value ? setConfirm(m.id) : pick(m.id))}
          className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-hover aria-selected:bg-hover"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate text-sm font-medium" title={m.id}>
                {nameOf(m.id)}
              </span>
              {m.research && <span className={tag}>{tr("research")}</span>}
              {top && (
                <span className={best} title={tr("ranksHighestOfThe")}>
                  {tr("bestFor", { join: top.join(" & ") })}
                </span>
              )}
            </span>
            {(card || m.provider) && (
              <span className="truncate text-xs text-muted">{card ? (m.provider ? tr("via", { blurb: card.blurb, label: m.provider.label }) : card.blurb) : tr("via2", { label: m.provider!.label })}</span>
            )}
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] leading-4 text-muted/80" title={allTags}>
              {m.vision && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title={tr("readsImagesYouAttach")}>
                  <ImageIcon size={12} /> {tr("images")}
                </span>
              )}
              {m.video && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title={tr("watchesVideosYouAttach")}>
                  <VideoIcon size={12} /> {tr("video")}
                </span>
              )}
              {isFast(m) && (
                <span className="inline-flex items-center gap-1 text-foreground/70" title={tr("aMixtureOfExperts")}>
                  <BoltIcon size={12} /> {tr("fast")}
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
          <span className="flex w-4 shrink-0 justify-center self-center">{m.id === value && !picked && <CheckIcon size={16} />}</span>
        </button>
        {confirm === m.id && (
          <div className="animate-fade-up mx-1 mb-1 rounded-xl bg-surface p-3 text-xs leading-5">
            <p>{tr("aResearchModelA")}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirm(null)} className="rounded-full px-3 py-1.5 text-muted hover:bg-hover">
                {tr("cancel")}
              </button>
              <button type="button" onClick={() => pick(m.id)} className="rounded-full bg-foreground px-3 py-1.5 font-medium text-background hover:opacity-85">
                {tr("useItAnyway")}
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
          if (forReply) {
            const at = ref.current?.getBoundingClientRect();
            const list = ref.current?.closest("[data-messages]")?.getBoundingClientRect();
            if (at && list) {
              const under = list.bottom - at.bottom - 12;
              const over = at.top - list.top - 12;
              setBelow(under > over);
              setRoom(Math.max(160, Math.min(544, Math.max(under, over))));
            }
          } else if (placement === "down") {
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
        aria-label={forReply ? tr("tryAnother") : tr("model", { label })}
        title={forReply ? tr("tryAnother") : current?.research ? tr("researchModel", { label }) : current?.provider ? tr("modelVia", { label, label2: current.provider.label }) : tr("model", { label })}
        className={
          forReply
            ? "flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground"
            : placement === "down"
              ? "mx-auto flex h-10 max-w-full min-w-0 items-center gap-1 rounded-full px-2 text-[15px] font-medium transition-colors hover:bg-hover"
              : "flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
        }
      >
        {forReply ? (
          <ShuffleIcon size={15} />
        ) : (
          <>
            {/* A dot only when something is wrong: the server is offline, or the list is still loading. */}
            {(loading || (!online && !current?.provider)) && (
              <span className={`h-2 w-2 shrink-0 rounded-full ${loading ? "animate-pulse bg-muted" : "bg-danger"}`} aria-hidden />
            )}
            <span className={`min-w-0 truncate ${placement === "down" ? "" : "max-w-32"} ${loading ? "shimmer-text" : ""}`}>{label}</span>
            {/* Where the chat goes, always (docs/product/web.md#model-picker): this computer, the user's provider, or our servers. */}
            {current && (
              <span
                className={`label max-w-28 shrink-0 truncate rounded-full border border-border px-1.5 text-[11px] ${placement === "down" ? "font-normal text-muted" : ""} ${placeSaid ? "@max-2xl:hidden" : ""}`}
                title={isAnywhereModel(current) ? tr("anywhereTitle") : current.provider && !isLocalModel(current) ? tr("sentWithYourKey", { label: current.provider.label }) : undefined}
              >
                {isLocalModel(current) ? tr("onThisComputer") : current.provider ? current.provider.label : tr("hosted")}
              </span>
            )}
            <ChevronDownIcon size={14} className="shrink-0" />
          </>
        )}
      </button>
      {open && (
        <div
          className={`animate-fade-up absolute z-30 flex w-[min(24rem,calc(100%-1rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-pop ${
            placement === "down" ? "inset-x-0 top-full mx-auto mt-1" : forReply ? `left-0 ${below ? "top-full mt-1" : "bottom-full mb-1"}` : "right-2 bottom-full mb-1.5"
          }`}
          style={{ maxHeight: room }}
        >
          {(models.length > FILTER_FROM || inDesktop || (onCustom && providers.length > 0)) && (
            <div className="border-b border-border p-2">
              <input
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={onCustom && providers.length ? tr("searchOrTypeAny") : tr("searchModels")}
                aria-label={tr("filterModelsOrType")}
                className="w-full rounded-lg bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted"
              />
            </div>
          )}
          {uses.length > 0 && (
            <div role="group" aria-label={tr("rankModelsFor")} className="m-2 mb-0 flex gap-0.5 rounded-full bg-surface p-0.5">
              {[{ id: null, label: tr("all") }, ...uses].map((s) => (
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
                <h3 className={heading} title={tr("rankedFromEachMaker")}>
                  <span className={headingText}>{tr("bestFor2", { focus: focus ?? "" })}</span>
                  <span className="text-[11px] text-muted/70">{tr("bestFirst")}</span>
                </h3>
                {ranked.length ? (
                  <ul role="listbox" aria-label={tr("rankedFor", { focus })}>
                    {ranked.map(row)}
                  </ul>
                ) : (
                  <p className="px-3 py-3 text-sm text-muted">{tr("noModelMatches")}</p>
                )}
              </section>
            )}
            {models.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted">{online ? <span className="shimmer-text">{tr("loadingModels")}</span> : tr("modelServerIsOffline")}</p>
            )}
            {q && shown.length === 0 && !custom.length && <p className="px-3 py-3 text-sm text-muted">{tr("noModelMatches")}</p>}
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
                <span className="truncate text-sm font-medium">{tr("use", { typed })}</span>
                <span className="text-xs text-muted">{tr("with")} {c.provider.label}{tr("evenIfItIsn")}</span>
              </button>
            ))}
            {!focus && onPreset && shownPresets.length > 0 && (
              <section>
                <h3 className={heading}>
                  <span className={headingText}>{tr("presets")}</span>
                  <span className="text-[11px] text-muted/70">{tr("presetsHint")}</span>
                </h3>
                <ul role="listbox" aria-label={tr("presets")}>
                  {shownPresets.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={p.id === preset}
                        onClick={() => {
                          onPreset(p.id);
                          setOpen(false);
                        }}
                        className="flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-hover aria-selected:bg-hover"
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-sm font-medium">{p.name}</span>
                          <span className="truncate text-xs text-muted">{tr("presetModel", { model: nameOf(p.model) })}</span>
                        </span>
                        <span className="flex w-4 shrink-0 justify-center self-center">{p.id === preset && <CheckIcon size={16} />}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!focus && (local.length > 0 || inDesktop) && (
              <section>
                <h3 className={heading} title={tr("runningInNeuralgtrDesktop")}>
                  <span className={headingText}>{tr("onThisComputer")}</span>
                  <span className="text-[11px] text-muted/70">{tr("privateOffline")}</span>
                </h3>
                <ul role="listbox" aria-label={tr("onThisComputer")}>
                  {local.map(row)}
                </ul>
                {inDesktop && <LocalOffer query={filter} />}
              </section>
            )}
            {!focus &&
              [...new Map(away.map((m) => [m.provider!.id, m.provider!])).values()].map((c) => (
                <section key={c.id}>
                  <h3 className={heading} title={tr("anywhereTitle")}>
                    <span className={headingText}>{tr("anywhere")}</span>
                    <span className="min-w-0 truncate text-[11px] text-muted/70">{tr("anywhereHint", { name: c.label })}</span>
                  </h3>
                  <ul role="listbox" aria-label={tr("models", { label: c.label })}>
                    {away.filter((m) => m.provider!.id === c.id).map(row)}
                  </ul>
                </section>
              ))}
            {!focus && groups.length > 0 && (
              <section>
                <h3 className={heading}>
                  <span className={headingText}>{tr("yourOwnModels")}</span>
                  <span className="text-[11px] text-muted/70">{tr("withYourKeys")}</span>
                </h3>
                {groups.map((g) => (
                  <ul key={g.provider.id} role="listbox" aria-label={tr("models", { label: g.provider.label })}>
                    {g.models.map(row)}
                  </ul>
                ))}
              </section>
            )}
            {!focus && family.length > 0 && (
              <section>
                <h3 className={heading} title={tr("ourOwnModelsGtr")}>
                  <span className={headingText}>{tr("gtrFamily")}</span>
                  <span className="text-[11px] text-muted/70">{tr("madeByNeuralgtr")}</span>
                </h3>
                <ul role="listbox" aria-label={tr("gtrFamily")}>
                  {family.map(row)}
                </ul>
              </section>
            )}
            {!focus && served.length > 0 && (
              <section>
                <h3 className={heading} title={tr("openModelsMadeBy")}>
                  <span className={headingText}>{tr("hostedOpenModels")}</span>
                  <span className="text-[11px] text-muted/70">{tr("onOurServers")}</span>
                </h3>
                <ul role="listbox" aria-label={tr("hostedOpenModels")}>
                  {served.map(row)}
                </ul>
              </section>
            )}
          </div>
          {/* Adding models is always one click away, wherever the list is scrolled to. */}
          {onConnect && (
            <div className="flex gap-1.5 border-t border-border p-2">
              {inDesktop && (
                <button type="button" onClick={() => (setOpen(false), onConnect("local"))} className={footerBtn} title={tr("addLocalHint")}>
                  <MonitorIcon size={15} /> <span className="truncate">{tr("addLocal")}</span>
                </button>
              )}
              {!inDesktop && forChat && (
                <button type="button" onClick={() => (setOpen(false), onConnect("computers"))} className={footerBtn} title={tr("yourComputerHint")}>
                  <MonitorIcon size={15} /> <span className="truncate">{tr("yourComputer")}</span>
                </button>
              )}
              <button type="button" onClick={() => (setOpen(false), onConnect("providers"))} className={footerBtn} title={tr("openaiAnthropicDeepseekGemini")}>
                <KeyIcon size={15} /> <span className="truncate">{tr("addApiKey")}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
