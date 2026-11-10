"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import {
  DownloadIcon,
  EditIcon,
  FolderIcon,
  LogoMark,
  MoreIcon,
  PinIcon,
  SearchIcon,
  SettingsIcon,
  SidebarIcon,
  TrashIcon,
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
  onExport: (id: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const DAY = 24 * 60 * 60 * 1000;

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

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-foreground";
const rowBtn = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-hover";

export function Sidebar(props: SidebarProps) {
  // Blank chats are not history; they only show up once something was sent. Project chats
  // are listed under their project.
  const projectIds = new Set(props.projects.map((p) => p.id));
  const started = props.conversations.filter((c) => c.messages.length > 0);
  const groups = groupChats(started.filter((c) => !c.projectId || !projectIds.has(c.projectId)));
  const activeProject = props.conversations.find((c) => c.id === props.activeId)?.projectId;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  return (
    <aside className="flex h-full w-full flex-col bg-sidebar">
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <div className="flex items-center gap-2 px-1.5">
          <LogoMark size={24} />
          <span className="text-[15px] font-semibold tracking-tight">NeuralGTR</span>
        </div>
        <button type="button" onClick={props.onClose} aria-label="Close sidebar" title="Close sidebar" className={iconBtn}>
          <SidebarIcon />
        </button>
      </div>

      <div className="px-3 pb-2">
        <button type="button" onClick={props.onNew} className={`${rowBtn} font-medium`}>
          <EditIcon size={17} />
          New chat
          <kbd className="ml-auto hidden font-sans text-xs font-normal text-muted md:inline">⇧⌘O</kbd>
        </button>
        <button type="button" onClick={props.onSearch} className={rowBtn}>
          <SearchIcon size={17} />
          Search chats
          <kbd className="ml-auto hidden font-sans text-xs text-muted md:inline">⌘K</kbd>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Chat history">
        <section className="mt-1">
          <h3 className="flex items-center justify-between px-2.5 pb-1 text-xs font-medium text-muted">
            Projects
            <button type="button" onClick={() => props.onEditProject("new")} className="rounded px-1 hover:text-foreground" title="New project">
              + New
            </button>
          </h3>
          {props.projects.length === 0 && (
            <p className="px-2.5 pb-1 text-xs text-muted">Instructions and files shared by a set of chats.</p>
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
                      className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-hover ${open ? "font-medium" : ""}`}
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
                    <ul className="ml-4 border-l border-border pl-1">
                      {chats.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => props.onSelect(c.id)}
                            aria-current={c.id === props.activeId ? "page" : undefined}
                            className={`w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm ${
                              c.id === props.activeId ? "bg-hover font-medium" : "hover:bg-hover/70"
                            }`}
                          >
                            {c.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        {groups.length === 0 && <p className="px-2.5 py-2 text-sm text-muted">Your chats will show up here.</p>}
        {groups.map(([label, items]) => (
          <section key={label} className="mt-3 first:mt-1">
            <h3 className="px-2.5 pb-1 text-xs font-medium text-muted">{label}</h3>
            <ul>
              {items.map((c) =>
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
                    active={c.id === props.activeId}
                    menuOpen={menuFor === c.id}
                    onSelect={() => props.onSelect(c.id)}
                    onMenu={(open) => setMenuFor(open ? c.id : null)}
                    onRename={() => setRenaming(c.id)}
                    onTogglePin={() => props.onTogglePin(c.id)}
                    onExport={() => props.onExport(c.id)}
                    onDelete={() => props.onDelete(c.id)}
                  />
                ),
              )}
            </ul>
          </section>
        ))}
      </nav>

      <div className="border-t border-border p-3">
        <button type="button" onClick={props.onOpenSettings} className={rowBtn}>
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
      className="w-full rounded-lg border border-muted/60 bg-background px-2.5 py-1.5 text-sm outline-none"
    />
  );
}

interface ChatRowProps {
  chat: Conversation;
  active: boolean;
  menuOpen: boolean;
  onSelect: () => void;
  onMenu: (open: boolean) => void;
  onRename: () => void;
  onTogglePin: () => void;
  onExport: () => void;
  onDelete: () => void;
}

function ChatRow({ chat, active, menuOpen, onSelect, onMenu, onRename, onTogglePin, onExport, onDelete }: ChatRowProps) {
  const ref = useRef<HTMLLIElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const item = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-hover";
  const run = (fn: () => void) => () => {
    onMenu(false);
    setConfirmDelete(false);
    fn();
  };

  return (
    <li ref={ref} className="group relative">
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={onRename}
        aria-current={active ? "page" : undefined}
        className={`w-full truncate rounded-lg py-2 pr-9 pl-2.5 text-left text-sm transition-colors ${
          active ? "bg-hover font-medium" : "hover:bg-hover/70"
        }`}
      >
        {chat.title}
      </button>
      <button
        type="button"
        onClick={() => {
          setConfirmDelete(false);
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
          className="animate-fade-up absolute top-full right-0 z-30 mt-1 w-48 rounded-xl border border-border bg-background p-1 shadow-[var(--shadow)]"
        >
          <button type="button" role="menuitem" onClick={run(onTogglePin)} className={item}>
            <PinIcon size={15} />
            {chat.pinned ? "Unpin" : "Pin"}
          </button>
          <button type="button" role="menuitem" onClick={run(onRename)} className={item}>
            <EditIcon size={15} />
            Rename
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
              className={`${item} bg-red-600 font-medium text-white hover:bg-red-700`}
            >
              <TrashIcon size={15} />
              Click to confirm
            </button>
          ) : (
            <button type="button" role="menuitem" onClick={() => setConfirmDelete(true)} className={`${item} text-red-600`}>
              <TrashIcon size={15} />
              Delete
            </button>
          )}
        </div>
      )}
    </li>
  );
}
