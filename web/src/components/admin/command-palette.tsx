"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Avatar } from "@/components/account/ui";
import { SearchIcon } from "@/components/ui/icons";
import { api } from "@/lib/accounts/client";
import type { AdminUserRow, Page } from "@/lib/accounts/types";
import { SECTION_IDS, SECTION_PERMISSION, type ConsoleRoute } from "@/lib/admin-routes";

import { useConsole } from "./console-context";

interface Item {
  key: string;
  label: string;
  hint?: string;
  route: ConsoleRoute;
  user?: { id: string };
}

/** Whether a section matches what was typed (its name, or words like "health" for System). */
const KEYWORDS: Partial<Record<string, string>> = {
  system: "health errors uptime memory database",
  audit: "log events history",
  staff: "roles sessions team",
  users: "accounts people",
  reports: "moderation flagged",
  docs: "documentation pages help articles publish",
  installs: "desktop downloads versions updates copies ngtr",
  analytics: "traffic visitors views countries referrers events vitals",
};

/**
 * Cmd+K / Ctrl+K: jump to a section or find an account by email, name or id. Arrow keys move,
 * Enter opens, Escape closes. Only sections the staff role may open are listed.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useTranslations("admin.commandPalette");
  const nav = useTranslations("admin.nav");
  const c = useConsole();
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQ("");
    setUsers([]);
    setActive(0);
    requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  // Account search, a moment after the last key.
  useEffect(() => {
    const term = q.trim();
    if (!open || !c.can("users.view") || term.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUsers([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api<Page<AdminUserRow>>(`/api/admin/users?${new URLSearchParams({ q: term, pageSize: "6", sort: "active" })}`)
        .then((r) => live && setUsers(r.items))
        .catch(() => live && setUsers([]));
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open, c]);

  const items = useMemo<Item[]>(() => {
    const term = q.trim().toLowerCase();
    const sections = SECTION_IDS.filter((s) => c.can(SECTION_PERMISSION[s]))
      .filter((s) => !term || `${nav("section", { id: s })} ${KEYWORDS[s] ?? ""}`.toLowerCase().includes(term))
      .map((s): Item => ({ key: `s:${s}`, label: nav("section", { id: s }), hint: tr("section"), route: { section: s } }));
    const people = users.map(
      (u): Item => ({ key: `u:${u.id}`, label: u.name || u.email, hint: u.name ? u.email : undefined, route: { section: "users", userId: u.id }, user: u }),
    );
    return [...sections, ...people];
  }, [q, users, c, tr, nav]);

  if (!open) return null;
  const pick = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    c.go(i.route);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(items[Math.min(active, items.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };
  const current = Math.min(active, Math.max(0, items.length - 1));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tr("goTo")}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <SearchIcon size={16} className="shrink-0 text-muted" />
          <input
            ref={input}
            value={q}
            onChange={(e) => (setQ(e.target.value), setActive(0))}
            onKeyDown={onKey}
            placeholder={c.can("users.view") ? tr("goToASection") : tr("goToASection2")}
            aria-label={tr("search")}
            role="combobox"
            aria-expanded="true"
            aria-controls="admin-palette-list"
            aria-activedescendant={items[current] ? `pal-${items[current].key}` : undefined}
            className="min-w-0 flex-1 bg-transparent py-3.5 text-base outline-none sm:text-sm"
          />
          <kbd className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted max-sm:hidden">{tr("esc")}</kbd>
        </div>
        <ul id="admin-palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{q.trim().length < 2 ? tr("typeToSearch") : tr("nothingFound")}</li>}
          {items.map((it, i) => (
            <li
              key={it.key}
              id={`pal-${it.key}`}
              role="option"
              aria-selected={i === current}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(it)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${i === current ? "bg-hover" : ""}`}
            >
              {it.user ? <Avatar id={it.user.id} size={24} /> : <span className="w-6 text-center text-muted">→</span>}
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-muted">{it.hint}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
