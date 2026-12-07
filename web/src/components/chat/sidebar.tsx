"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import Link from "next/link";
import { useTranslations } from "next-intl";

import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ClockIcon,
  CodeIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FolderIcon,
  HeartIcon,
  LogoLockup,
  MoreIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShareIcon,
  SidebarIcon,
  TrashIcon,
  UsersIcon,
} from "@/components/ui/icons";
import type { Conversation, Project } from "@/types/chat";

interface SidebarProps {
  conversations: Conversation[];
  projects: Project[];
  activeId: string | null;
  /** New chat inside a project. */
  onNewInProject: (projectId: string) => void;
  /** Opens the project dialog (`"new"` creates one). */
  onEditProject: (project: Project | "new") => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSearch: () => void;
  /** Opens scheduled chats (docs/product/web.md#scheduled-chats); without it (signed out, or the server doesn't run them) there's no row. */
  onSchedules?: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  /** Moves a chat into a project, or out of any project (`projectId` undefined). */
  onMove: (id: string, projectId?: string) => void;
  onExport: (id: string) => void;
  /** Opens the share dialog for a chat (docs/product/sharing.md). */
  onShare: (id: string) => void;
  /** Desktop app: move a chat's task into a new Code session (docs/product/web.md#continue-in-code); unset elsewhere. */
  onContinueInCode?: (id: string) => void;
  onOpenSettings: () => void;
  /** Opens the Donate dialog. */
  onDonate?: () => void;
  onClose: () => void;
  /** The account row (sign in / the signed-in person), above Settings. */
  account?: ReactNode;
  /** Which part of the app is open: chats, or Code (its projects take the sidebar's middle part). */
  view?: "chat" | "code";
  /** Opens Code in the same window (no page load); without it, Code is a link. */
  onCode?: () => void;
  /** Back to chats from Code, shown above Code while Code's projects fill the sidebar. */
  onChats?: () => void;
  /** Receives the element Code renders its projects into while `view` is "code". */
  codeSlot?: (el: HTMLElement | null) => void;
  /** The experimental new look (docs/product/web.md#new-look): search becomes a field-like row at the top. */
  calm?: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
/** Shortcut keys are symbols, the same in every language (the rows' words are in the catalog). */
const NEW_CHAT_KEYS = "⌘O";
const SEARCH_KEYS = "⌘K";
/** About the height of a chat's options menu (px): below this much room it opens upward. */
const MENU_ROOM = 290;

type ChatGroup = "pinned" | "today" | "yesterday" | "week" | "month" | "older";
const GROUP_ORDER: ChatGroup[] = ["pinned", "today", "yesterday", "week", "month", "older"];

/** Buckets chats the way people scan history: Pinned, Today, Yesterday, Previous 7 / 30 days, Older. */
function groupChats(conversations: Conversation[]): [ChatGroup, Conversation[]][] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const group = (c: Conversation): ChatGroup =>
    c.pinned
      ? "pinned"
      : c.updatedAt >= startOfToday
        ? "today"
        : c.updatedAt >= startOfToday - DAY
          ? "yesterday"
          : c.updatedAt >= startOfToday - 7 * DAY
            ? "week"
            : c.updatedAt >= startOfToday - 30 * DAY
              ? "month"
              : "older";
  const groups = new Map<ChatGroup, Conversation[]>(GROUP_ORDER.map((k) => [k, []]));
  for (const c of conversations) groups.get(group(c))!.push(c);
  return [...groups].filter(([, items]) => items.length > 0);
}

const groupLabel = "label px-3 pb-1.5 text-muted";

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";
const rowBtn = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-hover";
/** The open chat: a grey row. */
const activeRow = "bg-hover font-medium text-foreground";
const idleRow = "text-foreground/85 hover:bg-hover hover:text-foreground";

export function Sidebar(props: SidebarProps) {
  const t = useTranslations("sidebar");
  // Code fills the sidebar only where it runs here (NeuralGTR Desktop, or a paired computer); in a browser the chats stay.
  const inCode = props.view === "code" && !!props.codeSlot;
  // Keys are written out in full so the catalog check can find them (docs/product/i18n.md#keys).
  const groupNames: Record<ChatGroup, string> = {
    pinned: t("groups.pinned"),
    today: t("groups.today"),
    yesterday: t("groups.yesterday"),
    week: t("groups.week"),
    month: t("groups.month"),
    older: t("groups.older"),
  };
  // Blank chats are not history; they only show up once something was sent. Project chats
  // are listed under their project.
  const projectIds = new Set(props.projects.map((p) => p.id));
  const started = props.conversations.filter((c) => c.messages.length > 0);
  const groups = groupChats(started.filter((c) => !c.projectId || !projectIds.has(c.projectId)));
  const activeProject = props.conversations.find((c) => c.id === props.activeId)?.projectId;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  /** One chat in a list: its row with the options menu, or the rename field. */
  const chatItem = (c: Conversation) =>
    renaming === c.id ? (
      <li key={c.id}>
        <RenameInput
          initial={c.title}
          onDone={(title) => {
            if (title !== null) props.onRename(c.id, title);
            setRenaming(null);
          }}
        />
      </li>
    ) : (
      <ChatRow
        key={c.id}
        chat={c}
        projects={props.projects}
        active={c.id === props.activeId}
        menuOpen={menuFor === c.id}
        onSelect={() => props.onSelect(c.id)}
        onMenu={(open) => setMenuFor(open ? c.id : null)}
        onRename={() => setRenaming(c.id)}
        onTogglePin={() => props.onTogglePin(c.id)}
        onMove={(projectId) => props.onMove(c.id, projectId)}
        onNewProject={() => props.onEditProject("new")}
        onExport={() => props.onExport(c.id)}
        onShare={() => props.onShare(c.id)}
        onContinueInCode={props.onContinueInCode ? () => props.onContinueInCode?.(c.id) : undefined}
        onDelete={() => props.onDelete(c.id)}
      />
    );

  return (
    <aside data-part="sidebar" className="flex h-full w-full flex-col border-r border-border bg-sidebar">
      {/* The desktop app shows no logo: the top row holds the window's buttons and the sidebar button (globals.css). */}
      <div data-titlebar="sidebar" className="flex h-16 items-center justify-between pr-3 pl-5">
        <div data-logo="titlebar" className="flex items-center">
          <LogoLockup height={26} />
        </div>
        <button type="button" onClick={props.onClose} aria-label={t("closeSidebar")} title={t("closeSidebar")} className={iconBtn}>
          <SidebarIcon />
        </button>
      </div>

      <div className="px-3 pb-2">
        {/* In Code these act on Code sessions: ⌘O starts one, ⌘K searches them (code-workspace.tsx). */}
        {!inCode && props.calm && (
          <button
            type="button"
            onClick={props.onSearch}
            className="mb-3 flex h-10 w-full items-center gap-2.5 rounded-full border border-border/60 bg-foreground/[0.03] px-3.5 text-sm text-muted transition-colors hover:text-foreground"
          >
            <SearchIcon size={16} />
            {t("searchChats")}
            <kbd className="ml-auto hidden font-sans text-xs md:inline">{SEARCH_KEYS}</kbd>
          </button>
        )}
        {!inCode && (
          <>
            <button
              type="button"
              onClick={props.onNew}
              title={t("newChatTitle", { shortcut: NEW_CHAT_KEYS })}
              className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-hover"
            >
              <PlusIcon size={17} />
              {t("newChat")}
              <kbd className="ml-auto hidden font-sans text-xs font-normal text-muted md:inline">{NEW_CHAT_KEYS}</kbd>
            </button>
            {!props.calm && (
              <button type="button" onClick={props.onSearch} className={rowBtn}>
                <SearchIcon size={17} />
                {t("searchChats")}
                <kbd className="ml-auto hidden font-sans text-xs text-muted md:inline">{SEARCH_KEYS}</kbd>
              </button>
            )}
            {props.onSchedules && (
              <button type="button" onClick={props.onSchedules} className={rowBtn}>
                <ClockIcon size={17} />
                {t("scheduled")}
              </button>
            )}
          </>
        )}
        {inCode && props.onChats && (
          <button
            type="button"
            onClick={props.onChats}
            className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-muted hover:bg-hover hover:text-foreground"
          >
            <ArrowLeftIcon size={17} />
            {t("chats")}
          </button>
        )}
        {/* Code: the coding agent in NeuralGTR Desktop (docs/product/desktop.md), opened in this same shell; in a browser, the page about it. */}
        {props.onCode ? (
          <button
            type="button"
            onClick={props.onCode}
            aria-current={props.view === "code" ? "page" : undefined}
            className={`${rowBtn} ${props.view === "code" ? activeRow : ""}`}
          >
            <CodeIcon size={17} />
            {t("code")}
          </button>
        ) : (
          <Link href="/app/code" className={rowBtn}>
            <CodeIcon size={17} />
            {t("code")}
          </Link>
        )}
      </div>

      {/* What the switch changes (it slides with the main column, switchView in chat-app.tsx). In NeuralGTR Desktop,
          Code's projects take the chat list's place; the slot stays mounted so Code keeps its place there while hidden.
          In a browser there are none, so the chats stay. */}
      <div className="app-nav flex min-h-0 flex-1 flex-col" data-swaps={props.codeSlot ? "" : undefined}>
        {props.codeSlot && <CodeSlot onSlot={props.codeSlot} className={`min-h-0 flex-1 overflow-y-auto ${inCode ? "" : "hidden"}`} />}
        <nav className={`flex-1 overflow-y-auto px-3 pb-3 ${inCode ? "hidden" : ""}`} aria-label={t("history")}>
        <section className="mt-2">
          <h3 className={`${groupLabel} flex items-center justify-between`}>
            {t("projects.heading")}
            <button type="button" onClick={() => props.onEditProject("new")} className="rounded-full px-1.5 hover:text-foreground" title={t("projects.newTitle")} data-tip="projects">
              {t("projects.new")}
            </button>
          </h3>
          {props.projects.length === 0 && (
            <p className="px-3 pb-1 text-xs leading-5 text-muted">{t("projects.empty")}</p>
          )}
          <ul>
            {props.projects.map((p) => {
              const chats = started.filter((c) => c.projectId === p.id);
              const open = activeProject === p.id;
              return (
                <li key={p.id}>
                  <div className="group flex items-center">
                    <button
                      type="button"
                      onClick={() => props.onNewInProject(p.id)}
                      title={t("projects.newChatIn", { project: p.name })}
                      className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-hover ${open ? "font-medium" : ""}`}
                    >
                      <FolderIcon size={16} />
                      <span className="truncate">{p.name}</span>
                      {chats.length > 0 && <span className="ml-auto text-xs text-muted">{chats.length}</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onEditProject(p)}
                      aria-label={t("projects.edit", { project: p.name })}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-foreground focus:opacity-100 max-md:opacity-100"
                    >
                      <MoreIcon size={16} />
                    </button>
                  </div>
                  {open && chats.length > 0 && (
                    <ul className="ml-5 border-l border-border pl-1.5">
                      {chats.map(chatItem)}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        {groups.length === 0 && <p className="px-3 py-3 text-xs leading-5 text-muted">{t("empty")}</p>}
        {groups.map(([group, items]) => (
          <section key={group} className="mt-5">
            <h3 className={groupLabel}>{groupNames[group]}</h3>
            <ul>
              {items.map(chatItem)}
            </ul>
          </section>
        ))}
        </nav>
      </div>

      <div className="flex flex-col gap-1 p-3">
        {/* Chats have Donate in their header (and the phone's More menu); Code has no header, so it's here. */}
        {props.onDonate && props.view === "code" && (
          <button type="button" onClick={props.onDonate} className={rowBtn}>
            <HeartIcon size={17} />
            {t("donate")}
          </button>
        )}
        <button type="button" onClick={props.onOpenSettings} className={rowBtn} data-tip="settings">
          <SettingsIcon size={17} />
          {t("settings")}
        </button>
        {props.account}
      </div>
    </aside>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const t = useTranslations("sidebar");
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") finish(value);
    else if (e.key === "Escape") {
      e.stopPropagation();
      finish(null);
    }
  };
  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(value)}
      onFocus={(e) => e.target.select()}
      autoFocus
      maxLength={120}
      aria-label={t("chatName")}
      className="w-full rounded-lg border border-muted bg-background px-3 py-2 text-sm outline-none"
    />
  );
}

interface ChatRowProps {
  chat: Conversation;
  projects: Project[];
  active: boolean;
  menuOpen: boolean;
  onSelect: () => void;
  onMenu: (open: boolean) => void;
  onRename: () => void;
  onTogglePin: () => void;
  onMove: (projectId?: string) => void;
  onNewProject: () => void;
  onExport: () => void;
  onShare: () => void;
  onContinueInCode?: () => void;
  onDelete: () => void;
}

function ChatRow(props: ChatRowProps) {
  const { chat, projects, active, menuOpen, onSelect, onMenu, onRename, onTogglePin, onMove, onNewProject, onExport, onShare, onContinueInCode, onDelete } =
    props;
  const t = useTranslations("sidebar.chat");
  const tc = useTranslations("common.actions");
  // Members can't rename a shared chat (the owner names it for everyone).
  const canRename = chat.shared?.role !== "member";
  const ref = useRef<HTMLLIElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The menu is drawn in a portal with fixed coordinates so the scrolling list (and the
  // phone drawer's transform) can't clip it; it opens below the row, above when there is
  // no room below, and otherwise sits wherever it fits in the window.
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  // The menu's second page: the projects this chat can move to.
  const [picking, setPicking] = useState(false);
  const targets = projects.filter((p) => p.id !== chat.projectId);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) onMenu(false);
    };
    // A fixed menu would drift away from its row, so scrolling or resizing closes it.
    const onMove = (e: Event) => {
      if (!(e.target instanceof Node && menuRef.current?.contains(e.target))) onMenu(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onMenu(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [menuOpen, onMenu]);

  // Place the menu against the row once its real height is known (it changes between pages).
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const row = ref.current?.getBoundingClientRect();
    if (!row) return;
    const h = menuRef.current?.offsetHeight ?? MENU_ROOM;
    const gap = 4;
    const edge = 8;
    const vh = window.innerHeight;
    let top = row.bottom + gap;
    if (top + h > vh - edge) top = row.top - gap - h >= edge ? row.top - gap - h : Math.max(edge, vh - edge - h);
    const right = Math.max(edge, window.innerWidth - row.right);
    setPos((p) => (p && p.top === top && p.right === right ? p : { top, right }));
  }, [menuOpen, picking, confirmDelete]);

  const item = "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-hover";
  const run = (fn: () => void) => () => {
    onMenu(false);
    setConfirmDelete(false);
    setPicking(false);
    fn();
  };

  return (
    <li ref={ref} className="group relative">
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={canRename ? onRename : undefined}
        aria-current={active ? "page" : undefined}
        className={`flex w-full items-baseline gap-2.5 rounded-lg py-2 pr-9 pl-3 text-left text-sm transition-colors ${active ? activeRow : idleRow}`}
      >
        <span className="min-w-0 flex-1 truncate">{chat.title}</span>
        {chat.shared && (
          <span className="shrink-0 self-center text-muted" title={t("shared", { members: chat.shared.members })} aria-label={t("sharedLabel")}>
            <UsersIcon size={14} />
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => {
          setConfirmDelete(false);
          setPicking(false);
          setPos(null);
          onMenu(!menuOpen);
        }}
        aria-label={t("options", { title: chat.title })}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title={tc("options")}
        className={`absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-opacity hover:text-foreground focus-visible:opacity-100 max-md:opacity-100 ${
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <MoreIcon size={16} />
      </button>
      {menuOpen &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={t("options", { title: chat.title })}
            style={pos ? { top: pos.top, right: pos.right } : { top: 0, right: 0, visibility: "hidden" }}
            className="animate-fade-up fixed z-50 max-h-[calc(100dvh-16px)] w-56 overflow-y-auto rounded-xl border border-border bg-background p-1.5 shadow-pop"
          >
          {picking ? (
            <>
              <button type="button" role="menuitem" onClick={() => setPicking(false)} className={`${item} text-muted`} autoFocus>
                <ArrowLeftIcon size={15} />
                {t("moveToProject")}
              </button>
              <div className="my-1 border-t border-border" />
              <div className="max-h-60 overflow-y-auto">
                {targets.map((p) => (
                  <button key={p.id} type="button" role="menuitem" onClick={run(() => onMove(p.id))} className={item}>
                    <FolderIcon size={15} />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
              {targets.length === 0 && !chat.projectId && <p className="px-2.5 py-1.5 text-xs text-muted">{t("noProjects")}</p>}
              {chat.projectId && (
                <button type="button" role="menuitem" onClick={run(() => onMove(undefined))} className={item}>
                  <CloseIcon size={15} />
                  {t("removeFromProject")}
                </button>
              )}
              <button type="button" role="menuitem" onClick={run(onNewProject)} className={item}>
                <PlusIcon size={15} />
                {t("newProject")}
              </button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={run(onTogglePin)} className={item}>
                <PinIcon size={15} />
                {t("pin", { pinned: String(!!chat.pinned) })}
              </button>
              {canRename && (
                <button type="button" role="menuitem" onClick={run(onRename)} className={item}>
                  <EditIcon size={15} />
                  {tc("rename")}
                </button>
              )}
              {!chat.private && (
                <button type="button" role="menuitem" onClick={run(onShare)} className={item}>
                  <ShareIcon size={15} />
                  {t("share", { shared: String(!!chat.shared) })}
                </button>
              )}
              <button type="button" role="menuitem" aria-haspopup="menu" onClick={() => setPicking(true)} className={item}>
                <FolderIcon size={15} />
                {t("moveToProject")}
                <ChevronDownIcon size={14} className="ml-auto -rotate-90 text-muted" />
              </button>
              <button type="button" role="menuitem" onClick={run(onExport)} className={item}>
                <DownloadIcon size={15} />
                {t("export")}
              </button>
              {onContinueInCode && !chat.shared && (
                <button type="button" role="menuitem" onClick={run(onContinueInCode)} className={item}>
                  <CodeIcon size={15} />
                  {t("continueInCode")}
                </button>
              )}
              {confirmDelete ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={run(onDelete)}
                  autoFocus
                  className="flex w-full items-center gap-2.5 rounded-xl bg-danger/12 px-2.5 py-2 text-left text-sm font-medium text-danger hover:bg-danger/20"
                >
                  <TrashIcon size={15} />
                  {t("confirmDelete", { role: chat.shared?.role ?? "none" })}
                </button>
              ) : (
                <button type="button" role="menuitem" onClick={() => setConfirmDelete(true)} className={`${item} text-danger`}>
                  <TrashIcon size={15} />
                  {tc("delete")}
                </button>
              )}
            </>
          )}
          </div>,
          document.body,
        )}
    </li>
  );
}

/** Where Code's project list goes (portaled in by components/code/code-workspace.tsx). */
function CodeSlot({ onSlot, className }: { onSlot?: (el: HTMLElement | null) => void; className: string }) {
  return <div ref={onSlot} className={className} />;
}
