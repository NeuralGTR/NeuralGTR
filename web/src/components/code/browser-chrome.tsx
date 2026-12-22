"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { AlertIcon, ArrowDownIcon, ArrowUpIcon, ClockIcon, CloseIcon, GlobeIcon, LockIcon, MonitorIcon, PlusIcon, SearchIcon, SparkleIcon, SpeakerIcon, SpeakerOffIcon, StopIcon } from "@/components/ui/icons";
import { hostOf, moveRow, shortAddress, type Connection } from "@/lib/browser/panel";
import type { BrowserState, BrowserSuggestions, BrowserTab } from "@/lib/browser/state";

/** The built-in browser's frame around the page (docs/product/code.md#the-agent-browser): tabs, address field, find bar, strips. */

export const iconBtn = "flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-hover aria-pressed:text-foreground";
export const pillBtn = "min-h-8 shrink-0 rounded-full border border-border px-3 text-xs whitespace-nowrap transition-colors hover:bg-hover disabled:opacity-40";

/** The row of tabs. `fresh` is the start page, a tab with nothing opened in it yet. */
export function TabStrip({ state, fresh, onSelect, onClose, onNew, onCloseFresh, onMute }: { state: BrowserState; fresh: boolean; onSelect: (id: string) => void; onClose: (id: string) => void; onNew: () => void; onCloseFresh: () => void; onMute: (t: BrowserTab) => void }) {
  const t = useTranslations("code.browserPanel");
  const chip = (on: boolean) => `group flex h-8 max-w-44 min-w-24 flex-1 items-center gap-1.5 rounded-lg pl-2.5 text-xs transition-colors ${on ? "bg-surface text-foreground" : "text-muted hover:bg-hover hover:text-foreground"}`;
  return (
    <div className="flex shrink-0 items-center gap-1 px-2 pt-1.5">
      <div role="group" aria-label={t("tabs")} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {state.tabs.map((tab) => {
          const on = !fresh && tab.id === state.active;
          const name = tab.title || hostOf(tab.url) || t("newTab");
          return (
            <div key={tab.id} className={chip(on)}>
              <button type="button" aria-current={on ? "page" : undefined} onClick={() => onSelect(tab.id)} title={`${name}\n${tab.url}`} className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left">
                {state.agent?.tab === tab.id ? (
                  <SparkleIcon size={13} aria-hidden={false} aria-label={t("agentTab")} className={`shrink-0 text-accent-ink ${state.agent.busy ? "animate-pulse" : ""}`} />
                ) : tab.loading ? (
                  <span aria-hidden className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />
                ) : tab.kind === "local" ? (
                  <MonitorIcon size={13} className="shrink-0" />
                ) : (
                  <GlobeIcon size={13} className="shrink-0" />
                )}
                <span className="truncate">{name}</span>
              </button>
              {on && (tab.audible || tab.muted) && (
                <button type="button" onClick={() => onMute(tab)} aria-label={tab.muted ? t("unmute") : t("mute")} title={tab.muted ? t("unmute") : t("mute")} className="shrink-0 rounded-md p-1 hover:bg-hover">
                  {tab.muted ? <SpeakerOffIcon size={12} /> : <SpeakerIcon size={12} />}
                </button>
              )}
              {!on && tab.audible && !tab.muted && <SpeakerIcon size={12} className="shrink-0" />}
              <button type="button" onClick={() => onClose(tab.id)} aria-label={t("closeTab", { title: name })} className="mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-foreground">
                <CloseIcon size={11} />
              </button>
            </div>
          );
        })}
        {fresh && state.tabs.length > 0 && (
          <div className={chip(true)}>
            <span className="min-w-0 flex-1 truncate">{t("newTab")}</span>
            <button type="button" onClick={onCloseFresh} aria-label={t("closeTab", { title: t("newTab") })} className="mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-foreground">
              <CloseIcon size={11} />
            </button>
          </div>
        )}
      </div>
      <button type="button" onClick={onNew} aria-label={t("newTab")} title={t("newTab")} className={iconBtn}>
        <PlusIcon size={15} />
      </button>
    </div>
  );
}

/** The sign beside the address; pressing it opens what the site may do. */
function ConnectionSign({ connection, open, onOpen }: { connection: Connection | null; open: boolean; onOpen: () => void }) {
  const t = useTranslations("code.browserPanel");
  if (!connection) return <SearchIcon size={13} className="ml-3 shrink-0 text-muted" />;
  const label = { secure: t("secure"), insecure: t("notSecure"), local: t("onThisComputer"), certificate: t("notPrivate") }[connection];
  const bad = connection === "insecure" || connection === "certificate";
  return (
    <button type="button" onClick={onOpen} aria-expanded={open} aria-label={t("aboutThisSite", { connection: label })} title={label} className={`ml-1 flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] hover:bg-hover ${bad ? "text-danger" : "text-muted"}`}>
      {bad ? <AlertIcon size={13} /> : connection === "local" ? <MonitorIcon size={13} /> : <LockIcon size={13} />}
      {bad && <span className="max-sm:hidden">{label}</span>}
    </button>
  );
}

export interface AddressProps {
  /** The address of the page shown ("" on the start page). */
  url: string;
  connection: Connection | null;
  infoOpen: boolean;
  onInfo: () => void;
  onOpen: (words: string) => void;
  suggest: (words: string) => Promise<BrowserSuggestions | null>;
  /** The field, so the panel can put the cursor in it. */
  field: React.RefObject<HTMLInputElement | null>;
  /** The buttons before and after the field. */
  before: ReactNode;
  after: ReactNode;
}

/**
 * The address field and what it suggests. The list is in the panel's flow, above the page: the page is a native view
 * that would cover anything drawn over it.
 */
export function AddressBar({ url, connection, infoOpen, onInfo, onOpen, suggest, field, before, after }: AddressProps) {
  const t = useTranslations("code.browserPanel");
  // What the user is typing; null shows the page's own address.
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<BrowserSuggestions | null>(null);
  const [row, setRow] = useState(-1);
  const asked = useRef(0);

  const stop = () => {
    asked.current++;
    setDraft(null);
    setFound(null);
    setRow(-1);
  };
  const type = (words: string) => {
    setDraft(words);
    setRow(-1);
    const mine = ++asked.current;
    if (!words.trim()) return setFound(null);
    void suggest(words).then((s) => mine === asked.current && setFound(s));
  };
  const go = (words: string) => {
    if (!words.trim()) return;
    stop();
    field.current?.blur();
    onOpen(words);
  };
  const visits = draft?.trim() ? (found?.visits ?? []) : [];
  const words = draft?.trim() ?? "";
  const listed = !!words && !!found;
  const option = (i: number) => `browser-suggestion-${i}`;
  const rowClass = (on: boolean) => `flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs ${on ? "bg-hover" : "hover:bg-hover"}`;

  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex items-center gap-0.5 px-2 py-1.5">
        {before}
        <form
          className="mx-1 flex h-8 min-w-0 flex-1 items-center rounded-full border border-border bg-surface focus-within:border-foreground/40"
          onSubmit={(e) => {
            e.preventDefault();
            go(visits[row]?.url ?? draft ?? "");
          }}
        >
          <ConnectionSign connection={draft === null ? connection : null} open={infoOpen} onOpen={onInfo} />
          <input
            ref={field}
            role="combobox"
            aria-expanded={listed}
            aria-controls="browser-suggestions"
            aria-activedescendant={listed ? option(row) : undefined}
            aria-autocomplete="list"
            value={draft ?? shortAddress(url)}
            onChange={(e) => type(e.target.value)}
            onFocus={(e) => {
              setDraft(url);
              const el = e.currentTarget;
              requestAnimationFrame(() => el.select());
            }}
            onBlur={stop}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setRow((r) => moveRow(r, e.key === "ArrowDown" ? 1 : -1, visits.length));
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
              }
            }}
            placeholder={t("searchOrEnterAn")}
            aria-label={t("address")}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            enterKeyHint="go"
            className="h-full min-w-0 flex-1 bg-transparent px-2 pr-3 text-xs outline-none"
          />
        </form>
        {after}
      </div>
      {listed && (
        // Pressing a row must not blur the field first, which would take the list away.
        <div id="browser-suggestions" role="listbox" aria-label={t("suggestions")} onPointerDown={(e) => e.preventDefault()} className="border-t border-border p-1.5">
          <button type="button" role="option" id={option(-1)} aria-selected={row === -1} tabIndex={-1} disabled={found.does === "nothing"} onClick={() => go(words)} className={rowClass(row === -1)}>
            {found.does === "search" ? <SearchIcon size={14} className="shrink-0 text-muted" /> : <GlobeIcon size={14} className="shrink-0 text-muted" />}
            <span className="min-w-0 truncate">
              {found.does === "search" ? t("searchFor", { engine: found.engine, words }) : found.does === "open" ? t("openAddress", { address: words }) : t("cantOpenThis")}
            </span>
          </button>
          {visits.map((v, i) => (
            <button key={v.url} type="button" role="option" id={option(i)} aria-selected={row === i} tabIndex={-1} onClick={() => go(v.url)} className={rowClass(row === i)}>
              <ClockIcon size={14} className="shrink-0 text-muted" />
              <span className="min-w-0 truncate">{v.title || hostOf(v.url)}</span>
              <span className="ml-auto min-w-0 shrink truncate text-muted">{shortAddress(v.url)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Finding words in the page. */
export function FindBar({ found, onFind, onClose }: { found: BrowserState["find"]; onFind: (words: string, o: { next: boolean; back: boolean }) => void; onClose: () => void }) {
  const t = useTranslations("code.browserPanel");
  const [words, setWords] = useState("");
  return (
    <form
      role="search"
      className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (words) onFind(words, { next: true, back: false });
      }}
    >
      <input
        autoFocus
        value={words}
        onChange={(e) => {
          setWords(e.target.value);
          if (e.target.value) onFind(e.target.value, { next: false, back: false });
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === "Enter" && e.shiftKey) {
            e.preventDefault();
            if (words) onFind(words, { next: true, back: true });
          }
        }}
        placeholder={t("findInPage")}
        aria-label={t("findInPage")}
        className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none"
      />
      <span role="status" className="shrink-0 text-xs text-muted tabular-nums">
        {words && found ? (found.matches ? t("matches", { at: found.at, count: found.matches }) : t("noMatches")) : ""}
      </span>
      <button type="button" disabled={!found?.matches} onClick={() => onFind(words, { next: true, back: true })} aria-label={t("previousMatch")} className={iconBtn}>
        <ArrowUpIcon size={13} />
      </button>
      <button type="submit" disabled={!found?.matches} aria-label={t("nextMatch")} className={iconBtn}>
        <ArrowDownIcon size={13} />
      </button>
      <button type="button" onClick={onClose} aria-label={t("closeFind")} className={iconBtn}>
        <CloseIcon size={13} />
      </button>
    </form>
  );
}

/** Says that the agent is using the browser, with the way to stop it, and that it was stopped. */
export function AgentBar({ state, onShow, onStop, onResume }: { state: BrowserState; onShow: (tab: string) => void; onStop: () => void; onResume: () => void }) {
  const t = useTranslations("code.browserPanel");
  if (state.held)
    return (
      <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-1.5 text-xs">
        <StopIcon size={13} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1">{t("youStoppedTheAgent")}</span>
        <button type="button" onClick={onResume} className={pillBtn}>
          {t("letItGoOn")}
        </button>
      </div>
    );
  if (!state.agent) return null;
  const here = state.agent.tab === state.active;
  const other = state.tabs.some((x) => x.id === state.agent!.tab) && !here;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 bg-accent px-3 py-1.5 text-xs text-accent-foreground">
      <SparkleIcon size={13} className={`shrink-0 ${state.agent.busy ? "animate-pulse" : ""}`} />
      <span className="min-w-0 flex-1 font-medium">{other ? t("agentInAnotherTab") : t("agentUsesThisPage")}</span>
      {other && (
        <button type="button" onClick={() => onShow(state.agent!.tab)} className="min-h-8 shrink-0 rounded-full border border-accent-foreground/40 px-3 text-xs whitespace-nowrap hover:bg-accent-foreground/15">
          {t("showIt")}
        </button>
      )}
      <button type="button" onClick={onStop} className="min-h-8 shrink-0 rounded-full border border-accent-foreground/40 px-3 text-xs whitespace-nowrap hover:bg-accent-foreground/15">
        {t("stopTheAgent")}
      </button>
    </div>
  );
}
