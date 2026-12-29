"use client";

import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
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
  MonitorIcon,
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
import { useShortcuts } from "@/hooks/use-shortcuts";
import { SERVE_GATE } from "@/lib/pairing/serve-token";
import type { Conversation, Project } from "@/types/chat";

import { ProjectGlyph } from "./project-tile";

interface SidebarProps {
  conversations: Conversation[];
  projects: Project[];
  activeId: string | null;
  /** New chat inside a project. */
  onNewInProject: (projectId: string) => void;
  /** The project's page (a blank chat in it, docs/product/web.md#projects). */
  onOpenProject: (projectId: string) => void;
  /** Opens the project dialog (`"new"` creates one; `withChat` is a chat moved into the new project once it's saved). */
  onEditProject: (project: Project | "new", withChat?: string) => void;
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
  /** Pins or unpins a chat. */
  onSetPinned: (id: string, pinned: boolean) => void;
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
  /** The page is `ngtr serve`'s own: Code on that computer and nothing else (docs/product/remote.md#a-server-ngtr-serve). */
  served?: { name: string | null } | null;
}

const DAY = 24 * 60 * 60 * 1000;
/** About the height of a chat's options menu (px): below this much room it opens upward. */
const MENU_ROOM = 290;

/** What a dragged chat row carries (its id), so drops from elsewhere (files, text) are ignored. */
const CHAT_DRAG = "application/x-neuralgtr-chat";

/**
 * A place a dragged chat can be dropped: a project, Pinned, the chat list, a new project. It lights up while a chat
 * is over it. The counter keeps it lit while the pointer crosses its children (each fires its own enter and leave).
 */
function DropTarget({ onDrop, className, overClass, children, as: Tag = "div" }: {
  onDrop: (chatId: string) => void;
  className?: string;
  overClass: string;
  children: ReactNode;
  as?: "div" | "section" | "li";
}) {
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const ours = (e: DragEvent) => e.dataTransfer.types.includes(CHAT_DRAG);
  return (
    <Tag
      className={`${className ?? ""} ${over ? overClass : ""}`}
      onDragEnter={(e: DragEvent) => {
        if (!ours(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e: DragEvent) => {
        if (!ours(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(e: DragEvent) => {
        if (!ours(e)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      }}
      onDrop={(e: DragEvent) => {
        if (!ours(e)) return;
        e.preventDefault();
        e.stopPropagation();
        depth.current = 0;
        setOver(false);
        const id = e.dataTransfer.getData(CHAT_DRAG);
        if (id) onDrop(id);
      }}
    >
      {children}
    </Tag>
  );
}

const dropLit = "rounded-lg bg-accent/10 ring-1 ring-accent/40";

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
  const keys = useShortcuts();
  // Code fills the sidebar only where it runs here (NeuralGTR Desktop, or a paired computer); in a browser the chats stay.
  const inCode = props.view === "code" && (!!props.codeSlot || !!props.served);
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
  const activeConv = props.conversations.find((c) => c.id === props.activeId);
  const activeProject = activeConv?.projectId;
  // The project whose page is open: a blank chat in it.
  const homeProject = activeConv && activeConv.messages.length === 0 ? activeConv.projectId : undefined;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Projects whose chats are listed under them. Opening a chat in a project opens that project (set while rendering
  // when the open chat's project changes, React's way to adjust state to a prop).
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(activeProject ? [activeProject] : []));
  const expand = (id: string, open = true) =>
    setExpanded((s) => (s.has(id) === open ? s : open ? new Set([...s, id]) : new Set([...s].filter((x) => x !== id))));
  const [seenProject, setSeenProject] = useState(activeProject);
  if (seenProject !== activeProject) {
    setSeenProject(activeProject);
    if (activeProject && !expanded.has(activeProject)) setExpanded(new Set([...expanded, activeProject]));
  }
  // A project made with a chat in it (a chat dropped on "new project") opens, so the chat stays in sight.
  const [seenProjects, setSeenProjects] = useState(props.projects);
  if (seenProjects !== props.projects) {
    setSeenProjects(props.projects);
    const known = new Set(seenProjects.map((p) => p.id));
    const fresh = props.projects.filter((p) => !known.has(p.id)).map((p) => p.id);
    if (fresh.length) setExpanded(new Set([...expanded, ...fresh]));
  }
  // The chat being dragged, so the drop places (Pinned, a new project) show while it moves.
  const [dragging, setDragging] = useState<string | null>(null);
  const chatById = (id: string) => props.conversations.find((c) => c.id === id);
  /** Into a project (opened, so the chat stays in sight). */
  const dropInProject = (projectId: string) => (id: string) => {
    if (chatById(id)?.projectId !== projectId) props.onMove(id, projectId);
    expand(projectId);
  };
  /** Into Pinned: pinned, and out of its project so it shows there. */
  const dropInPinned = (id: string) => {
    const c = chatById(id);
    if (!c) return;
    if (c.projectId) props.onMove(id, undefined);
    if (!c.pinned) props.onSetPinned(id, true);
  };
  /** Onto the chat list: a plain chat again, out of Pinned and any project. */
  const dropInChats = (id: string) => {
    const c = chatById(id);
    if (!c) return;
    if (c.projectId) props.onMove(id, undefined);
    if (c.pinned) props.onSetPinned(id, false);
  };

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
        onMove={(projectId) => {
          props.onMove(c.id, projectId);
          if (projectId) expand(projectId);
        }}
        onNewProject={() => props.onEditProject("new", c.id)}
        onDragStart={() => {
          setMenuFor(null);
          setDragging(c.id);
        }}
        onDragEnd={() => setDragging(null)}
        onExport={() => props.onExport(c.id)}
        onShare={() => props.onShare(c.id)}
        onContinueInCode={props.onContinueInCode ? () => props.onContinueInCode?.(c.id) : undefined}
        onDelete={() => props.onDelete(c.id)}
      />
    );

  return (
    <aside className="flex h-full w-full flex-col border-r border-border bg-sidebar">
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
        {!inCode && (
          <>
            <button
              type="button"
              onClick={props.onNew}
              title={t("newChatTitle", { shortcut: keys.text("newChat") })}
              className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-hover"
            >
              <PlusIcon size={17} />
              {t("newChat")}
              <kbd className="ml-auto hidden font-sans text-xs font-normal text-muted md:inline">{keys.labels("newChat").join(keys.platform.mac ? "" : "+")}</kbd>
            </button>
            <button type="button" onClick={props.onSearch} className={rowBtn}>
              <SearchIcon size={17} />
              {t("searchChats")}
              <kbd className="ml-auto hidden font-sans text-xs text-muted md:inline">{keys.labels("searchChats").join(keys.platform.mac ? "" : "+")}</kbd>
            </button>
            {props.onSchedules && (
              <button type="button" onClick={props.onSchedules} className={rowBtn}>
                <ClockIcon size={17} />
                {t("scheduled")}
              </button>
            )}
          </>
        )}
        {inCode && props.onChats && !props.served && (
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
          {props.projects.length === 0 && !dragging && (
            <p className="px-3 pb-1 text-xs leading-5 text-muted">{t("projects.empty")}</p>
          )}
          <ul>
            {props.projects.map((p) => {
              const chats = started.filter((c) => c.projectId === p.id);
              const open = expanded.has(p.id);
              return (
                <DropTarget as="li" key={p.id} onDrop={dropInProject(p.id)} overClass={dropLit}>
                  <div className={`group flex items-center rounded-lg hover:bg-hover ${homeProject === p.id ? "bg-hover" : ""}`}>
                    {/* The folder turns into the arrow that shows or hides the project's chats; the name opens its page. */}
                    <button
                      type="button"
                      onClick={() => expand(p.id, !open)}
                      aria-expanded={open}
                      aria-label={t("projects.toggle", { project: p.name })}
                      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:text-foreground"
                    >
                      <ProjectGlyph project={p} className="transition-opacity group-hover:opacity-0" />
                      <ChevronDownIcon size={14} className={`absolute opacity-0 transition group-hover:opacity-100 ${open ? "" : "-rotate-90"}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        props.onOpenProject(p.id);
                        expand(p.id);
                      }}
                      className={`flex min-w-0 flex-1 items-center gap-2 py-2 pr-1 text-left text-sm ${activeProject === p.id ? "font-medium" : ""}`}
                    >
                      <span className="truncate">{p.name}</span>
                      {p.shared && <UsersIcon size={13} className="shrink-0 text-muted" />}
                      {chats.length > 0 && <span className="ml-auto text-xs text-muted group-hover:hidden max-md:hidden">{chats.length}</span>}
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
                  {open && (
                    <ul className="ml-5 border-l border-border pl-1.5">
                      {chats.map(chatItem)}
                      {chats.length === 0 && (
                        <li>
                          <button type="button" onClick={() => props.onNewInProject(p.id)} className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm text-muted hover:bg-hover hover:text-foreground">
                            <PlusIcon size={14} />
                            {t("newChat")}
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </DropTarget>
              );
            })}
          </ul>
          {dragging && (
            <DropTarget
              onDrop={(id) => props.onEditProject("new", id)}
              className="mt-1 flex items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted"
              overClass="border-accent/60 bg-accent/10 text-foreground"
            >
              <PlusIcon size={15} />
              {t("projects.dropNew")}
            </DropTarget>
          )}
        </section>
        {dragging && !groups.some(([g]) => g === "pinned") && (
          <DropTarget
            as="section"
            onDrop={dropInPinned}
            className="mt-5 rounded-lg border border-dashed border-border"
            overClass="border-accent/60 bg-accent/10"
          >
            <h3 className={groupLabel}>{groupNames.pinned}</h3>
            <p className="flex items-center gap-2 px-3 pb-2 text-xs text-muted">
              <PinIcon size={13} />
              {t("dropToPin")}
            </p>
          </DropTarget>
        )}
        {groups.length === 0 && !dragging && <p className="px-3 py-3 text-xs leading-5 text-muted">{t("empty")}</p>}
        {dragging && !groups.some(([g]) => g !== "pinned") && (
          <DropTarget
            as="section"
            onDrop={dropInChats}
            className="mt-5 rounded-lg border border-dashed border-border"
            overClass="border-accent/60 bg-accent/10"
          >
            <h3 className={groupLabel}>{t("chats")}</h3>
            <p className="px-3 pb-2 text-xs text-muted">{t("dropToChats")}</p>
          </DropTarget>
        )}
        {groups.map(([group, items]) => (
          <DropTarget as="section" key={group} onDrop={group === "pinned" ? dropInPinned : dropInChats} className="mt-5" overClass={dropLit}>
            <h3 className={groupLabel}>{groupNames[group]}</h3>
            <ul>
              {items.map(chatItem)}
            </ul>
          </DropTarget>
        ))}
        </nav>
      </div>

      <div className="flex flex-col gap-1 p-3">
        {/* Which computer this is, and the page to disconnect from it. */}
        {props.served && (
          <a href={SERVE_GATE} title={t("servedManage")} className={`${rowBtn} text-muted hover:text-foreground`}>
            <MonitorIcon size={17} className="shrink-0" />
            <span className="truncate">{props.served.name ? t("servedOn", { name: props.served.name }) : t("servedOnUnnamed")}</span>
          </a>
        )}
        {/* Chats have Donate in their header (and the phone's More menu); Code has no header, so it's here. */}
        {props.onDonate && props.view === "code" && !props.served && (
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
  onDragStart: () => void;
  onDragEnd: () => void;
  onExport: () => void;
  onShare: () => void;
  onContinueInCode?: () => void;
  onDelete: () => void;
}

function ChatRow(props: ChatRowProps) {
  const { chat, projects, active, menuOpen, onSelect, onMenu, onRename, onTogglePin, onMove, onNewProject, onExport, onShare, onContinueInCode, onDelete } =
    props;
  const [lifted, setLifted] = useState(false);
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
    <li
      ref={ref}
      className={`group relative ${lifted ? "opacity-40" : ""}`}
      // Drag a chat onto a project, Pinned or the chat list (the drop places are in Sidebar); phones use the menu.
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(CHAT_DRAG, chat.id);
        e.dataTransfer.effectAllowed = "move";
        setLifted(true);
        props.onDragStart();
      }}
      onDragEnd={() => {
        setLifted(false);
        props.onDragEnd();
      }}
    >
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
