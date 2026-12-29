"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { ArrowLeftIcon, ArrowUpRightIcon, CloseIcon, MoreIcon, PlusIcon, SidebarIcon, UndoIcon, type IconProps } from "@/components/ui/icons";
import { useDismiss } from "@/hooks/use-dismiss";
import { useShortcuts } from "@/hooks/use-shortcuts";
import type { SessionTabs, TabsEvent } from "@/lib/agent/session-tabs";
import type { CodeSession } from "@/lib/agent/sessions";
import type { MyWindow } from "@/lib/desktop/app-windows";
import type { ShortcutId } from "@/lib/shortcuts";

const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

interface Props {
  state: SessionTabs;
  send: (ev: TabsEvent) => void;
  sessions: Record<string, CodeSession>;
  running: Record<string, { pending?: unknown }>;
  mine: MyWindow | null;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onNew: () => void;
  /** Shows a session in a window of its own, or in the window with this id. */
  onMove: (session: string, to?: string) => void;
}

/**
 * The open sessions as tabs, across the top of Code in the desktop app (docs/product/code.md#session-tabs): what each
 * is doing, its close button, dragging to reorder, and a menu (the ⋯ button or a right click) with everything else.
 */
export function SessionTabStrip({ state, send, sessions, running, mine, sidebarOpen, onOpenSidebar, onNew, onMove }: Props) {
  const t = useTranslations("code.sessionTabs");
  const keys = useShortcuts();
  const strip = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; left: number | null } | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const { tabs, active } = state;

  // The shown tab is always in view, also after a shortcut, a click in the sidebar or a narrower window.
  useEffect(() => {
    const list = strip.current?.querySelector('[role="tablist"]');
    if (!list) return;
    // Also called once when it starts observing.
    const resized = new ResizeObserver(() => list.querySelector('[role="tab"][aria-selected="true"]')?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    resized.observe(list);
    return () => resized.disconnect();
  }, [active, tabs]);

  const onKeyDown = (e: KeyboardEvent, id: string) => {
    const at = tabs.indexOf(id);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (e.key === "Delete") send({ type: "close", id });
    else if (to === null || !tabs[to]) return;
    else {
      send({ type: "open", id: tabs[to] });
      strip.current?.querySelector<HTMLElement>(`[data-tab="${tabs[to]}"]`)?.focus();
    }
    e.preventDefault();
  };

  const drop = (target: string) => {
    if (dragged) send({ type: "move", id: dragged, index: tabs.indexOf(target) });
    setDragged(null);
    setOver(null);
  };

  return (
    <div ref={strip} data-titlebar="main" data-sidebar-closed={sidebarOpen ? undefined : ""} className="relative flex h-[50px] shrink-0 items-end gap-1 border-b border-border bg-sidebar px-2">
      {!sidebarOpen && (
        <button type="button" onClick={onOpenSidebar} aria-label={t("openSidebar")} title={t("openSidebar")} className={`${iconBtn} mb-0.5`}>
          <SidebarIcon />
        </button>
      )}
      <div role="tablist" aria-label={t("label")} className="flex min-w-0 items-end overflow-x-auto [scrollbar-width:none]">
        {tabs.map((id) => {
          const s = sessions[id];
          if (!s) return null;
          const on = id === active;
          const run = running[id];
          const status = run?.pending ? "waiting" : run ? "working" : s.unread && !on ? "unread" : "idle";
          const dot = { waiting: "bg-[#d97706]", working: "animate-pulse bg-accent", unread: "bg-accent", idle: "" }[status];
          return (
            <div
              key={id}
              role="presentation"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                // Not text, so a tab dropped in the message box writes nothing there.
                e.dataTransfer.setData("application/x-neuralgtr-tab", id);
                setDragged(id);
              }}
              onDragEnd={() => (setDragged(null), setOver(null))}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                if (over !== id) setOver(id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenu({ id, left: e.clientX - (strip.current?.getBoundingClientRect().left ?? 0) });
              }}
              onAuxClick={(e) => e.button === 1 && send({ type: "close", id })}
              className={`group relative -mb-px flex h-9 w-44 min-w-28 shrink items-center rounded-t-xl border border-b-0 [-webkit-app-region:no-drag] ${
                on ? "z-10 border-border bg-background" : "border-transparent text-muted hover:bg-hover hover:text-foreground"
              } ${dragged === id ? "opacity-50" : ""} ${
                over === id && dragged && dragged !== id
                  ? tabs.indexOf(dragged) < tabs.indexOf(id)
                    ? "shadow-[inset_-2px_0_0_var(--accent)]"
                    : "shadow-[inset_2px_0_0_var(--accent)]"
                  : ""
              }`}
            >
              <button
                type="button"
                role="tab"
                data-tab={id}
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                title={s.title}
                onClick={() => send({ type: "open", id })}
                onKeyDown={(e) => onKeyDown(e, id)}
                className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-t-xl pl-3 text-left text-[13px]"
              >
                {dot && <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />}
                <span className={`truncate ${on || status === "unread" ? "font-medium" : ""}`}>{s.title}</span>
                {status !== "idle" && <span className="sr-only">{t("status", { status })}</span>}
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => send({ type: "close", id })}
                aria-label={t("closeNamed", { title: s.title })}
                title={t("withKeys", { label: t("close"), keys: on ? keys.text("closeTab") : "none" })}
                className={`mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-hover hover:text-foreground focus-visible:opacity-100 ${on ? "text-muted" : "opacity-0 group-hover:opacity-100"}`}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" onClick={onNew} aria-label={t("new")} title={t("withKeys", { label: t("new"), keys: keys.text("newChat") })} className={`${iconBtn} mb-0.5`}>
        <PlusIcon size={16} />
      </button>
      <span className="flex-1" />
      {active && (
        <>
          <button type="button" onClick={() => onMove(active)} aria-label={t("newWindow")} title={t("newWindow")} className={`${iconBtn} mb-0.5 max-sm:hidden`}>
            <ArrowUpRightIcon size={16} />
          </button>
          <button
            type="button"
            onPointerDown={(e) => menu && e.stopPropagation()}
            onClick={() => setMenu(menu ? null : { id: active, left: null })}
            aria-label={t("options")}
            aria-haspopup="menu"
            aria-expanded={!!menu}
            title={t("options")}
            className={`${iconBtn} mb-0.5`}
          >
            <MoreIcon size={17} />
          </button>
        </>
      )}
      {menu && tabs.includes(menu.id) && (
        <TabMenu
          {...menu}
          state={state}
          send={send}
          mine={mine}
          title={(id) => sessions[id]?.title}
          onMove={onMove}
          keys={(id) => keys.labels(id).join(keys.platform.mac ? "" : "+")}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function TabMenu({
  id,
  left,
  state,
  send,
  mine,
  title,
  onMove,
  keys,
  onClose,
}: {
  id: string;
  /** Where it was asked for; null under the ⋯ button. */
  left: number | null;
  state: SessionTabs;
  send: (ev: TabsEvent) => void;
  mine: MyWindow | null;
  title: (session: string) => string | undefined;
  onMove: (session: string, to?: string) => void;
  keys: (id: ShortcutId) => string;
  onClose: () => void;
}) {
  const t = useTranslations("code.sessionTabs");
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, ref);
  useEffect(() => ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(), []);
  const at = state.tabs.indexOf(id);
  const others = mine?.windows.filter((w) => w.id !== mine.id) ?? [];
  const row = (label: string, Icon: ((p: IconProps) => React.ReactNode) | null, run: () => void, opts: { off?: boolean; keys?: string; flip?: boolean; key?: string } = {}) => (
    <button
      key={opts.key}
      type="button"
      role="menuitem"
      disabled={opts.off}
      onClick={() => {
        onClose();
        run();
      }}
      className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left hover:bg-hover focus-visible:bg-hover disabled:opacity-40 max-sm:min-h-11"
    >
      <span className="flex w-4 shrink-0 justify-center text-muted">{Icon && <Icon size={15} className={opts.flip ? "-scale-x-100" : undefined} />}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {opts.keys && <kbd className="shrink-0 font-sans text-xs text-muted">{opts.keys}</kbd>}
    </button>
  );
  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const next = items.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
    items[(next + items.length) % items.length]?.focus();
  };
  const line = <div className="mx-2 my-1 border-t border-border" />;
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={t("options")}
      onKeyDown={move}
      style={left === null ? { right: 8 } : { left: `clamp(8px, ${left}px, calc(100% - 17rem))` }}
      className="absolute top-full z-40 mt-1 w-64 max-w-[calc(100%-1rem)] rounded-xl border border-border bg-background p-1 text-sm shadow-pop"
    >
      {row(t("newWindow"), ArrowUpRightIcon, () => onMove(id))}
      {others.map((w) => {
        const shows = w.active && title(w.active);
        return row(w.kind === "main" ? t("moveToMain") : shows ? t("moveTo", { title: shows }) : t("moveToEmpty"), null, () => onMove(id, w.id), { key: w.id });
      })}
      {line}
      {row(t("moveLeft"), ArrowLeftIcon, () => send({ type: "move", id, index: at - 1 }), { off: at === 0 })}
      {row(t("moveRight"), ArrowLeftIcon, () => send({ type: "move", id, index: at + 1 }), { off: at === state.tabs.length - 1, flip: true })}
      {line}
      {row(t("close"), CloseIcon, () => send({ type: "close", id }), { keys: id === state.active ? keys("closeTab") : "" })}
      {row(t("closeOthers"), null, () => send({ type: "closeOthers", id }), { off: state.tabs.length < 2 })}
      {row(t("reopen"), UndoIcon, () => send({ type: "reopen" }), { off: !state.closed.length, keys: keys("reopenTab") })}
    </div>
  );
}
