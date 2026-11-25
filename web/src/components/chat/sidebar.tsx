"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import {
  ArrowLeftIcon,
  ChevronDownIcon,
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
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  /** Moves a chat into a project, or out of any project (`projectId` undefined). */
  onMove: (id: string, projectId?: string) => void;
  onExport: (id: string) => void;
  /** Opens the share dialog for a chat (docs/sharing.md). */
  onShare: (id: string) => void;
  onOpenSettings: () => void;
  /** Opens the Donate dialog. */
  onDonate?: () => void;
  onClose: () => void;
  /** The account row (sign in / the signed-in person), above Settings. */
  account?: ReactNode;
}

const DAY = 24 * 60 * 60 * 1000;
/** About the height of a chat's options menu (px): below this much room it opens upward. */
const MENU_ROOM = 290;

/** Buckets chats the way people scan history: Pinned, Today, Yesterday, Previous 7 / 30 days, Older. */
function groupChats(conversations: Conversation[]): [string, Conversation[]][] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const label = (c: Conversation) =>
    c.pinned
      ? "Pinned"
      : c.updatedAt >= startOfToday
        ? "Today"
        : c.updatedAt >= startOfToday - DAY
          ? "Yesterday"
          : c.updatedAt >= startOfToday - 7 * DAY
            ? "Previous 7 days"
            : c.updatedAt >= startOfToday - 30 * DAY
              ? "Previous 30 days"
              : "Older";
  const order = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"];
  const groups = new Map<string, Conversation[]>(order.map((k) => [k, []]));
  for (const c of conversations) groups.get(label(c))!.push(c);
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
        onDelete={() => props.onDelete(c.id)}
      />
    );

  return (
    <aside className="flex h-full w-full flex-col border-r border-border bg-sidebar">
      <div className="flex h-16 items-center justify-between pr-3 pl-5">
        <div className="flex items-center">
          <LogoLockup height={20} />
        </div>
        <button type="button" onClick={props.onClose} aria-label="Close sidebar" title="Close sidebar" className={iconBtn}>
          <SidebarIcon />
        </button>
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={props.onNew}
          title="New chat (⇧⌘O)"
          className="mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-hover"
        >
          <PlusIcon size={17} />
          New chat
        </button>
        <button type="button" onClick={props.onSearch} className={rowBtn}>
          <SearchIcon size={17} />
          Search chats
          <kbd className="ml-auto hidden font-sans text-xs text-muted md:inline">⌘K</kbd>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Chat history">
        <section className="mt-2">
          <h3 className={`${groupLabel} flex items-center justify-between`}>
            Projects
            <button type="button" onClick={() => props.onEditProject("new")} className="rounded-full px-1.5 hover:text-foreground" title="New project" data-tip="projects">
              + New
            </button>
          </h3>
          {props.projects.length === 0 && (
            <p className="px-3 pb-1 text-xs leading-5 text-muted">A folder of chats that share instructions and files.</p>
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
                      title={`New chat in ${p.name}`}
                      className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-hover ${open ? "font-medium" : ""}`}
                    >
                      <FolderIcon size={16} />
                      <span className="truncate">{p.name}</span>
                      {chats.length > 0 && <span className="ml-auto text-xs text-muted">{chats.length}</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onEditProject(p)}
                      aria-label={`Edit project ${p.name}`}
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
        {groups.length === 0 && <p className="px-3 py-3 text-xs leading-5 text-muted">Your chats will show up here.</p>}
        {groups.map(([label, items]) => (
          <section key={label} className="mt-5">
            <h3 className={groupLabel}>{label}</h3>
            <ul>
              {items.map(chatItem)}
            </ul>
          </section>
        ))}
      </nav>

      <div className="flex flex-col gap-1 p-3">
        {props.account}
        {props.onDonate && (
          <button type="button" onClick={props.onDonate} className={rowBtn}>
            <HeartIcon size={17} />
            Donate
          </button>
        )}
        <button type="button" onClick={props.onOpenSettings} className={rowBtn} data-tip="settings">
          <SettingsIcon size={17} />
          Settings
        </button>
      </div>
    </aside>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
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
      aria-label="Chat name"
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
  onDelete: () => void;
}

function ChatRow(props: ChatRowProps) {
  const { chat, projects, active, menuOpen, onSelect, onMenu, onRename, onTogglePin, onMove, onNewProject, onExport, onShare, onDelete } =
    props;
  // Members can't rename a shared chat (the owner names it for everyone).
  const canRename = chat.shared?.role !== "member";
  const ref = useRef<HTMLLIElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The menu opens upward when the scrolling list has no room for it below the row.
  const [up, setUp] = useState(false);
  // The menu's second page: the projects this chat can move to.
  const [picking, setPicking] = useState(false);
  const targets = projects.filter((p) => p.id !== chat.projectId);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onMenu(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onMenu(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen, onMenu]);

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
          <span className="shrink-0 self-center text-muted" title={`Shared · ${chat.shared.members} people`} aria-label="Shared chat">
            <UsersIcon size={14} />
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => {
          setConfirmDelete(false);
          setPicking(false);
          const row = ref.current?.getBoundingClientRect();
          const list = ref.current?.closest("nav")?.getBoundingClientRect();
          if (row) setUp(row.bottom + MENU_ROOM > (list?.bottom ?? window.innerHeight) && row.top - MENU_ROOM > (list?.top ?? 0));
          onMenu(!menuOpen);
        }}
        aria-label={`Options for ${chat.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Options"
        className={`absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-opacity hover:text-foreground focus-visible:opacity-100 max-md:opacity-100 ${
          menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        <MoreIcon size={16} />
      </button>
      {menuOpen && (
        <div
          role="menu"
          aria-label={`Options for ${chat.title}`}
          className={`animate-fade-up absolute right-0 z-30 w-56 rounded-xl ${up ? "bottom-full mb-1" : "top-full mt-1"} border border-border bg-background p-1.5 shadow-pop`}
        >
          {picking ? (
            <>
              <button type="button" role="menuitem" onClick={() => setPicking(false)} className={`${item} text-muted`} autoFocus>
                <ArrowLeftIcon size={15} />
                Move to project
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
              {targets.length === 0 && !chat.projectId && <p className="px-2.5 py-1.5 text-xs text-muted">No projects yet.</p>}
              {chat.projectId && (
                <button type="button" role="menuitem" onClick={run(() => onMove(undefined))} className={item}>
                  <CloseIcon size={15} />
                  Remove from project
                </button>
              )}
              <button type="button" role="menuitem" onClick={run(onNewProject)} className={item}>
                <PlusIcon size={15} />
                New project…
              </button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={run(onTogglePin)} className={item}>
                <PinIcon size={15} />
                {chat.pinned ? "Unpin" : "Pin"}
              </button>
              {canRename && (
                <button type="button" role="menuitem" onClick={run(onRename)} className={item}>
                  <EditIcon size={15} />
                  Rename
                </button>
              )}
              {!chat.private && (
                <button type="button" role="menuitem" onClick={run(onShare)} className={item}>
                  <ShareIcon size={15} />
                  {chat.shared ? "Sharing…" : "Share…"}
                </button>
              )}
              <button type="button" role="menuitem" aria-haspopup="menu" onClick={() => setPicking(true)} className={item}>
                <FolderIcon size={15} />
                Move to project
                <ChevronDownIcon size={14} className="ml-auto -rotate-90 text-muted" />
              </button>
              <button type="button" role="menuitem" onClick={run(onExport)} className={item}>
                <DownloadIcon size={15} />
                Export as Markdown
              </button>
              {confirmDelete ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={run(onDelete)}
                  autoFocus
                  className="flex w-full items-center gap-2.5 rounded-xl bg-danger/12 px-2.5 py-2 text-left text-sm font-medium text-danger hover:bg-danger/20"
                >
                  <TrashIcon size={15} />
                  {chat.shared?.role === "owner" ? "Delete for everyone" : chat.shared ? "Leave and delete" : "Delete this chat"}
                </button>
              ) : (
                <button type="button" role="menuitem" onClick={() => setConfirmDelete(true)} className={`${item} text-danger`}>
                  <TrashIcon size={15} />
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
