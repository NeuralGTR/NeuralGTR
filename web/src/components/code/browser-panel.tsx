"use client";

import { useEffect, useRef, useState } from "react";

import { desktopCall, onDesktopEvent, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { ArrowLeftIcon, CloseIcon, GlobeIcon, RefreshIcon } from "@/components/ui/icons";

/** The main process's view of a project's page (desktop/src/code/browser.ts BrowserState). */
export interface BrowserState {
  project: string;
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  opened?: boolean;
}

/** Things drawn over the page's area (menus, dialogs): the native view would cover them, so it steps aside. */
const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"], dialog[open], [aria-modal="true"]';

const btn = "flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * The Inspector's Browser tab (docs/product/desktop.md#the-agent-browser): the agent's browser for this project,
 * docked here. The page itself is a native view the main process lays over the area below the toolbar; this
 * component reports where that area is and moves the view aside when a menu or dialog would be covered.
 */
export function BrowserPanel({ project }: { project: CodeProject }) {
  const [state, setState] = useState<BrowserState | null>(null);
  // What the user is typing in the address field; null shows the page's own address.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);

  const call = async (op: Record<string, unknown>) => {
    setError(null);
    try {
      const s = await desktopCall<BrowserState>("code:browser-view", { project: project.id, ...op });
      setState(s);
      return s;
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, ""));
      return null;
    }
  };

  useEffect(() => {
    let live = true;
    const off = onDesktopEvent("code:browser-state", (d) => {
      const s = d as BrowserState;
      if (live && s.project === project.id) setState(s);
    });
    void desktopCall<BrowserState>("code:browser-view", { project: project.id, op: "state" }).then(
      (s) => live && setState(s),
      () => live && setState({ project: project.id, open: false, url: "", title: "", loading: false, canGoBack: false, canGoForward: false }),
    );
    return () => {
      live = false;
      off();
    };
  }, [project.id]);

  // Keep the native view over the area: on every size or layout change, and out of the way of menus and dialogs.
  const open = !!state?.open;
  useEffect(() => {
    const el = area.current;
    if (!el || !open) return;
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
  }, [open, project.id]);

  if (!state) return <p className="p-4 text-sm text-muted">Opening the browser…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <button type="button" onClick={() => void call({ op: "back" })} disabled={!state.canGoBack} aria-label="Back" className={btn}>
          <ArrowLeftIcon size={15} />
        </button>
        <button type="button" onClick={() => void call({ op: "forward" })} disabled={!state.canGoForward} aria-label="Forward" className={btn}>
          <ArrowLeftIcon size={15} className="rotate-180" />
        </button>
        <button type="button" onClick={() => void call({ op: "reload" })} disabled={!state.open} aria-label="Reload" className={btn}>
          <RefreshIcon size={14} className={state.loading ? "animate-spin" : ""} />
        </button>
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            const url = (draft ?? "").trim();
            if (!url) return;
            setDraft(null);
            (document.activeElement as HTMLElement | null)?.blur();
            void call({ op: "open", url });
          }}
        >
          <input
            value={draft ?? state.url}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(null)}
            placeholder="localhost:3000 or index.html"
            aria-label="Address"
            title={state.title || state.url}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="min-h-8 w-full rounded-full border border-border bg-transparent px-3 font-mono text-xs outline-none focus:border-foreground/40"
          />
        </form>
        {state.open && (
          <button type="button" onClick={() => void call({ op: "close" })} aria-label="Close page" title="Close page" className={btn}>
            <CloseIcon size={14} />
          </button>
        )}
      </div>
      {error && <p className="shrink-0 border-b border-border px-4 py-2 text-xs text-danger">{error}</p>}
      <div ref={area} className="relative min-h-0 flex-1 bg-white">
        {!state.open && (
          <div className="flex h-full flex-col items-center justify-center gap-2 bg-background px-6 text-center">
            <GlobeIcon size={22} className="text-muted" />
            <p className="text-sm font-medium">No page open</p>
            <p className="max-w-xs text-xs text-muted">
              The agent opens your dev server or a page in the project here to check its work. You can open one too: type
              an address above, like <code className="font-mono">localhost:3000</code>. Only this computer&apos;s servers and the
              project&apos;s files.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
