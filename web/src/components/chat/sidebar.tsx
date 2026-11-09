"use client";

import { useEffect, useState } from "react";

import { CheckIcon, EditIcon, LogoMark, SettingsIcon, SidebarIcon, TrashIcon } from "@/components/ui/icons";
import type { Conversation } from "@/types/chat";

interface SidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const DAY = 24 * 60 * 60 * 1000;

/** Buckets chats the way people scan history: Today, Yesterday, Previous 7 / 30 days, Older. */
function groupByDate(conversations: Conversation[]): [string, Conversation[]][] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const label = (t: number) =>
    t >= startOfToday
      ? "Today"
      : t >= startOfToday - DAY
        ? "Yesterday"
        : t >= startOfToday - 7 * DAY
          ? "Previous 7 days"
          : t >= startOfToday - 30 * DAY
            ? "Previous 30 days"
            : "Older";
  const groups = new Map<string, Conversation[]>();
  for (const c of conversations) {
    const key = label(c.updatedAt);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups];
}

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-foreground";

export function Sidebar({ conversations, activeId, onSelect, onNew, onDelete, onOpenSettings, onClose }: SidebarProps) {
  // Blank chats are not history; they only show up once something was sent.
  const groups = groupByDate(conversations.filter((c) => c.messages.length > 0));
  // Delete takes two clicks: the trash icon arms it, a second click on the check confirms.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <aside className="flex h-full w-full flex-col bg-sidebar">
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <div className="flex items-center gap-2 px-1.5">
          <LogoMark size={24} />
          <span className="text-[15px] font-semibold tracking-tight">NeuralGTR</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close sidebar" title="Close sidebar" className={iconBtn}>
          <SidebarIcon />
        </button>
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors hover:bg-hover"
        >
          <EditIcon size={17} />
          New chat
          <kbd className="ml-auto hidden font-sans text-xs font-normal text-muted md:inline">⇧⌘O</kbd>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Chat history">
        {groups.length === 0 && <p className="px-2.5 py-2 text-sm text-muted">Your chats will show up here.</p>}
        {groups.map(([label, items]) => (
          <section key={label} className="mt-3 first:mt-1">
            <h3 className="px-2.5 pb-1 text-xs font-medium text-muted">{label}</h3>
            <ul>
              {items.map((c) => {
                const active = c.id === activeId;
                return (
                  <li key={c.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => onSelect(c.id)}
                      aria-current={active ? "page" : undefined}
                      className={`w-full truncate rounded-lg py-2 pr-9 pl-2.5 text-left text-sm transition-colors ${
                        active ? "bg-hover font-medium" : "hover:bg-hover/70"
                      }`}
                    >
                      {c.title}
                    </button>
                    {armed === c.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          setArmed(null);
                          onDelete(c.id);
                        }}
                        onBlur={() => setArmed(null)}
                        autoFocus
                        aria-label={`Confirm delete: ${c.title}`}
                        title="Click again to delete"
                        className="absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md bg-red-600 text-white"
                      >
                        <CheckIcon size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setArmed(c.id)}
                        aria-label={`Delete chat: ${c.title}`}
                        title="Delete"
                        className="absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 max-md:opacity-100"
                      >
                        <TrashIcon size={15} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>

      <div className="border-t border-border p-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-hover"
        >
          <SettingsIcon size={17} />
          Settings
        </button>
      </div>
    </aside>
  );
}
