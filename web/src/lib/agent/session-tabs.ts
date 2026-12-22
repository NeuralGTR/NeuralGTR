/**
 * The session tabs of one window of NeuralGTR Code (docs/product/code.md#session-tabs): which sessions are open, in
 * what order, which one is shown, and the ones closed lately. Pure: the workspace sends events and the main process
 * keeps the result with the window (desktop/src/windows.ts), so a restart brings the tabs back.
 */

export interface SessionTabs {
  /** Until the window's saved tabs are here, nothing is shown, pruned or reported. */
  status: "loading" | "ready";
  tabs: string[];
  /** The one shown; null only when there are no tabs. */
  active: string | null;
  /** Closed ones and where they were, the latest last. */
  closed: { id: string; index: number }[];
}

export type TabsEvent =
  /** The window's saved tabs arrived; a session opened meanwhile stays open and shown. */
  | { type: "restored"; tabs: string[]; active: string | null }
  /** Shows a session, in a new tab after the shown one unless it has a tab. */
  | { type: "open"; id: string }
  | { type: "close"; id: string }
  | { type: "closeOthers"; id: string }
  /** Puts a tab at `index` of the list as it will be. */
  | { type: "move"; id: string; index: number }
  | { type: "reopen" }
  | { type: "next" }
  | { type: "previous" }
  /** The sessions there are: tabs of deleted ones go, and can't be reopened. */
  | { type: "sessions"; ids: ReadonlySet<string> };

/** More open tabs than this and the first one closes (desktop/src/windows-machine.ts keeps as many). */
export const MAX_TABS = 30;
const MAX_CLOSED = 20;

export const noTabs = (): SessionTabs => ({ status: "loading", tabs: [], active: null, closed: [] });

function close(s: SessionTabs, id: string): SessionTabs {
  const index = s.tabs.indexOf(id);
  if (index < 0) return s;
  const tabs = s.tabs.filter((x) => x !== id);
  // The tab that takes its place is shown, or the new last one.
  const active = s.active === id ? (tabs[index] ?? tabs[index - 1] ?? null) : s.active;
  return { ...s, tabs, active, closed: [...s.closed.filter((c) => c.id !== id), { id, index }].slice(-MAX_CLOSED) };
}

function insert(s: SessionTabs, id: string, index: number): SessionTabs {
  const open: SessionTabs = {
    ...s,
    tabs: [...s.tabs.slice(0, index), id, ...s.tabs.slice(index)],
    active: id,
    closed: s.closed.filter((c) => c.id !== id),
  };
  return open.tabs.length > MAX_TABS ? close(open, open.tabs.find((x) => x !== id)!) : open;
}

function step(s: SessionTabs, by: 1 | -1): SessionTabs {
  if (s.tabs.length < 2 || !s.active) return s;
  return { ...s, active: s.tabs[(s.tabs.indexOf(s.active) + by + s.tabs.length) % s.tabs.length] };
}

export function transition(s: SessionTabs, ev: TabsEvent): SessionTabs {
  switch (ev.type) {
    case "restored": {
      if (s.status === "ready") return s;
      const saved = [...new Set(ev.tabs)].slice(0, MAX_TABS);
      const tabs = [...saved, ...s.tabs.filter((id) => !saved.includes(id))].slice(-MAX_TABS);
      const active = s.active ?? (ev.active && tabs.includes(ev.active) ? ev.active : (tabs[0] ?? null));
      return { ...s, status: "ready", tabs, active };
    }
    case "open":
      if (s.tabs.includes(ev.id)) return s.active === ev.id ? s : { ...s, active: ev.id };
      return insert(s, ev.id, s.active ? s.tabs.indexOf(s.active) + 1 : s.tabs.length);
    case "close":
      return close(s, ev.id);
    case "closeOthers":
      if (!s.tabs.includes(ev.id)) return s;
      return s.tabs.filter((id) => id !== ev.id).reduce(close, { ...s, active: ev.id });
    case "move": {
      const from = s.tabs.indexOf(ev.id);
      const to = Math.max(0, Math.min(ev.index, s.tabs.length - 1));
      if (from < 0 || from === to) return s;
      const rest = s.tabs.filter((id) => id !== ev.id);
      return { ...s, tabs: [...rest.slice(0, to), ev.id, ...rest.slice(to)] };
    }
    case "reopen": {
      const last = s.closed.at(-1);
      return last ? insert(s, last.id, Math.min(last.index, s.tabs.length)) : s;
    }
    case "next":
      return step(s, 1);
    case "previous":
      return step(s, -1);
    case "sessions": {
      if (s.status === "loading") return s;
      const gone = s.tabs.filter((id) => !ev.ids.has(id));
      const closed = s.closed.filter((c) => ev.ids.has(c.id));
      if (!gone.length && closed.length === s.closed.length) return s;
      return { ...gone.reduce(close, s), closed };
    }
  }
}
