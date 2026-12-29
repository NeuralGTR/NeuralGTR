"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { ActionMenu, type ActionMenuItem } from "@/components/chat/action-menu";
import { ArrowLeftIcon, ClockIcon, CloseIcon, DownloadIcon, MoreIcon, PlusIcon, RefreshIcon, SearchIcon, SettingsIcon, SpeakerIcon, SpeakerOffIcon, ZoomInIcon, ZoomOutIcon } from "@/components/ui/icons";
import { connectionOf, shortAddress } from "@/lib/browser/panel";
import type { BrowserSettingsInfo, BrowserState, BrowserSuggestions, Visit } from "@/lib/browser/state";
import { useMediaQuery } from "@/hooks/use-media-query";
import { desktopCall, onDesktopEvent, type CodeProject } from "@/lib/desktop/desktop-bridge";

import { AddressBar, AgentBar, FindBar, TabStrip, iconBtn } from "./browser-chrome";
import { DownloadsPage, HistoryPage, ProblemPage, SiteInfo, StartPage } from "./browser-pages";

/** Things drawn over the page's area (menus, dialogs): the native view would cover them, so it steps aside. */
const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"], dialog[open], [aria-modal="true"]';

const EMPTY = { open: false, url: "", title: "", loading: false, canGoBack: false, canGoForward: false, tabs: [], active: null, kind: null, zoom: 100, downloads: [], held: false } satisfies Omit<BrowserState, "project">;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");

/**
 * The Inspector's Browser tab (docs/product/code.md#the-agent-browser): the built-in browser for this project, which
 * the user and the agent share. The page itself is a native view the main process lays over the area below the
 * toolbar; this component reports where that area is and moves the view aside when a menu or dialog would be covered.
 * For the same reason suggestions, the find bar and site info are in the flow above the page, never drawn over it.
 */
export function BrowserPanel({ project, onSettings }: { project: CodeProject; onSettings?: () => void }) {
  const t = useTranslations("code.browserPanel");
  const narrow = useMediaQuery("(max-width: 639px)");
  const format = useFormatter();
  const [state, setState] = useState<BrowserState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A new tab: the start page, until something is opened in it.
  const [fresh, setFresh] = useState(false);
  const [sheet, setSheet] = useState<"downloads" | "history" | null>(null);
  const [finding, setFinding] = useState(false);
  const [info, setInfo] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const ask = async <T,>(op: Record<string, unknown>): Promise<T | null> => {
    try {
      return await desktopCall<T>("code:browser-view", { project: project.id, ...op });
    } catch (e) {
      setError(errorText(e));
      return null;
    }
  };
  const call = async (op: Record<string, unknown>) => {
    setError(null);
    const s = await ask<BrowserState>(op);
    if (s) setState(s);
  };
  /** Back to the pages: the start page and the browser's own pages close. */
  const toPage = () => {
    setFresh(false);
    setSheet(null);
    setInfo(false);
  };
  const newTab = () => {
    setSheet(null);
    setInfo(false);
    setFinding(false);
    setFresh(true);
    requestAnimationFrame(() => field.current?.focus());
  };
  const openAddress = (url: string) => {
    const newOne = fresh;
    toPage();
    void call({ op: "open", url, newTab: newOne });
  };
  const closeFind = () => {
    setFinding(false);
    void call({ op: "find-stop" });
  };

  useEffect(() => {
    let live = true;
    const off = onDesktopEvent("code:browser-state", (d) => {
      const s = d as BrowserState;
      if (!live || s.project !== project.id) return;
      setState(s);
      if (s.opened) {
        setFresh(false);
        setSheet(null);
      }
      // Shortcuts pressed while the page had the keyboard.
      if (s.command === "address") field.current?.focus();
      else if (s.command === "find") setFinding(true);
      else if (s.command === "new-tab") {
        setSheet(null);
        setInfo(false);
        setFresh(true);
        requestAnimationFrame(() => field.current?.focus());
      }
    });
    void desktopCall<BrowserState>("code:browser-view", { project: project.id, op: "state" }).then(
      (s) => live && setState(s),
      () => live && setState({ project: project.id, ...EMPTY }),
    );
    return () => {
      live = false;
      off();
    };
  }, [project.id]);

  const starting = !!state && (fresh || !state.tabs.length);
  const showing = !!state?.open && !starting && !sheet && !state.problem;

  // Keep the native view over the area: on every size or layout change, and out of the way of menus and dialogs.
  useEffect(() => {
    const el = area.current;
    if (!el || !showing) return;
    let frame = 0;
    let last = "";
    const send = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const covered = [...document.querySelectorAll(OVERLAYS)].some((o) => {
        if (el.contains(o)) return false;
        const b = o.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
      });
      const msg = covered || r.width < 1 || r.height < 1 ? "undock" : JSON.stringify({ x: r.left, y: r.top, width: r.width, height: r.height });
      if (msg === last) return;
      last = msg;
      void desktopCall("code:browser-view", msg === "undock" ? { project: project.id, op: "undock" } : { project: project.id, op: "dock", rect: JSON.parse(msg) }).catch(() => {});
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(send);
    };
    const size = new ResizeObserver(schedule);
    size.observe(el);
    size.observe(document.body);
    const dom = new MutationObserver(schedule);
    dom.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "role", "aria-modal", "style", "class"] });
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      size.disconnect();
      dom.disconnect();
      window.removeEventListener("resize", schedule);
      void desktopCall("code:browser-view", { project: project.id, op: "undock" }).catch(() => {});
    };
  }, [showing, project.id]);

  if (!state)
    return (
      <p role="status" className="p-4 text-sm text-muted">
        {t("openingTheBrowser")}
      </p>
    );

  const connection = starting ? null : connectionOf(state);
  const tab = state.tabs.find((x) => x.id === state.active);
  const downloading = state.downloads.filter((d) => d.state === "running" || d.state === "asking").length;
  const onPage = state.open && !starting;
  const items: ActionMenuItem[] = [
    { label: t("newTab"), icon: PlusIcon, onSelect: newTab },
    { label: t("findInPage"), icon: SearchIcon, disabled: !onPage, onSelect: () => setFinding(true) },
    // The toolbar has no room for these on a phone.
    ...(narrow && onPage
      ? [
          { label: t("zoomIn"), icon: ZoomInIcon, onSelect: () => void call({ op: "zoom", to: "in" }) },
          { label: t("zoomOut"), icon: ZoomOutIcon, onSelect: () => void call({ op: "zoom", to: "out" }) },
        ]
      : []),
    ...(tab && onPage ? [{ label: tab.muted ? t("unmute") : t("mute"), icon: tab.muted ? SpeakerIcon : SpeakerOffIcon, onSelect: () => void call({ op: "mute" }) }] : []),
    { label: t("downloads"), icon: DownloadIcon, onSelect: () => setSheet("downloads") },
    { label: t("history"), icon: ClockIcon, onSelect: () => setSheet("history") },
    ...(onSettings ? [{ label: t("browserSettings"), hint: t("browserSettingsHint"), icon: SettingsIcon, onSelect: onSettings }] : []),
  ];

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
        const key = e.key.toLowerCase();
        if (key === "l") field.current?.focus();
        else if (key === "f" && onPage) setFinding(true);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <TabStrip
        state={state}
        fresh={fresh}
        onSelect={(id) => {
          toPage();
          setFinding(false);
          void call({ op: "select", tab: id });
        }}
        onClose={(id) => void call({ op: "close-tab", tab: id })}
        onNew={newTab}
        onCloseFresh={() => setFresh(false)}
        onMute={() => void call({ op: "mute" })}
      />
      <div className="relative shrink-0">
        <AddressBar
          url={starting ? "" : state.url}
          connection={connection}
          infoOpen={info}
          onInfo={() => setInfo((v) => !v)}
          onOpen={openAddress}
          suggest={(query) => ask<BrowserSuggestions>({ op: "suggest", query })}
          field={field}
          before={
            <>
              <button type="button" onClick={() => void call({ op: "back" })} disabled={!onPage || !state.canGoBack} aria-label={t("back")} title={t("back")} className={iconBtn}>
                <ArrowLeftIcon size={15} />
              </button>
              <button type="button" onClick={() => void call({ op: "forward" })} disabled={!onPage || !state.canGoForward} aria-label={t("forward")} title={t("forward")} className={iconBtn}>
                <ArrowLeftIcon size={15} className="rotate-180" />
              </button>
              <button type="button" onClick={() => void call({ op: state.loading ? "stop" : "reload" })} disabled={!onPage} aria-label={state.loading ? t("stopLoading") : t("reload")} title={state.loading ? t("stopLoading") : t("reload")} className={iconBtn}>
                {state.loading ? <CloseIcon size={14} /> : <RefreshIcon size={14} />}
              </button>
            </>
          }
          after={
            <>
              {onPage && state.zoom !== 100 && (
                <button type="button" onClick={() => void call({ op: "zoom", to: "reset" })} aria-label={t("resetZoom", { zoom: format.number(state.zoom / 100, { style: "percent" }) })} title={t("resetZoom", { zoom: format.number(state.zoom / 100, { style: "percent" }) })} className="h-7 shrink-0 rounded-full border border-border px-2 text-[11px] text-muted tabular-nums hover:bg-hover">
                  {format.number(state.zoom / 100, { style: "percent" })}
                </button>
              )}
              {onPage && !narrow && (
                <span className="flex shrink-0">
                  <button type="button" onClick={() => void call({ op: "zoom", to: "out" })} aria-label={t("zoomOut")} title={t("zoomOut")} className={iconBtn}>
                    <ZoomOutIcon size={15} />
                  </button>
                  <button type="button" onClick={() => void call({ op: "zoom", to: "in" })} aria-label={t("zoomIn")} title={t("zoomIn")} className={iconBtn}>
                    <ZoomInIcon size={15} />
                  </button>
                </span>
              )}
              {state.downloads.length > 0 && (
                <button type="button" aria-pressed={sheet === "downloads"} onClick={() => setSheet((s) => (s === "downloads" ? null : "downloads"))} aria-label={downloading ? t("downloadsRunning", { count: downloading }) : t("downloads")} title={t("downloads")} className={`${iconBtn} relative`}>
                  <DownloadIcon size={15} />
                  {downloading > 0 && <span aria-hidden className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-accent" />}
                </button>
              )}
              <ActionMenu label={t("menu")} title={t("menu")} items={items} direction="down" align="right" buttonClassName={iconBtn}>
                <MoreIcon size={16} />
              </ActionMenu>
            </>
          }
        />
        {state.loading && onPage && (
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
            <span className="block h-full w-1/3 animate-pulse bg-accent" />
          </span>
        )}
      </div>
      <AgentBar
        state={state}
        onShow={(id) => {
          toPage();
          void call({ op: "select", tab: id });
        }}
        onStop={() => void call({ op: "agent", on: false })}
        onResume={() => void call({ op: "agent", on: true })}
      />
      {info && connection && (
        <SiteInfo
          key={state.url}
          url={state.url}
          connection={connection}
          load={() => ask<BrowserSettingsInfo>({ op: "settings" })}
          onForget={(site) => ask<BrowserSettingsInfo>({ op: "forget-site", site })}
          onForgetPermission={(site, permission) => ask<BrowserSettingsInfo>({ op: "forget-permission", site, permission })}
          onSettings={onSettings}
        />
      )}
      {finding && onPage && !sheet && <FindBar key={state.active} found={state.find} onFind={(text, o) => void call({ op: "find", text, ...o })} onClose={closeFind} />}
      {state.notice && onPage && !sheet && (
        <p role="status" className="shrink-0 border-b border-border bg-surface px-4 py-2 text-xs break-words">
          {t("pageTriedToOpen", { address: shortAddress(state.notice) })}
        </p>
      )}
      {error && (
        <p role="alert" className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-2 text-xs text-danger">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label={t("dismiss")}>
            <CloseIcon size={12} />
          </button>
        </p>
      )}
      <div ref={area} className="relative min-h-0 flex-1 bg-background">
        {sheet === "downloads" ? (
          <DownloadsPage list={state.downloads} onShow={(id) => void call({ op: "download-show", id })} onCancel={(id) => void call({ op: "download-cancel", id })} onClose={() => setSheet(null)} />
        ) : sheet === "history" ? (
          <HistoryPage search={(query) => ask<Visit[]>({ op: "history", query }).then((v) => v ?? [])} onOpen={openAddress} onClear={() => ask({ op: "history-clear" })} onClose={() => setSheet(null)} />
        ) : starting ? (
          <StartPage load={() => ask<Visit[]>({ op: "history", query: "" }).then((v) => v ?? [])} onOpen={openAddress} onSignIns={onSettings} />
        ) : state.problem ? (
          <ProblemPage problem={state.problem} onRetry={() => void call({ op: "reload" })} />
        ) : null}
      </div>
    </div>
  );
}
