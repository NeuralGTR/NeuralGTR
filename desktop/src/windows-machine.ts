/**
 * The app's windows (docs/product/desktop.md#windows): which are open, where, and with which session tabs, and which
 * come back at the next start. Pure: windows.ts sends the events and does the work. There is one main window (chats
 * and Code, web/src/components/chat/chat-app.tsx) and any number of Code windows, which show sessions only: chats are
 * kept by one page, so a second one can't write over them.
 */

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowRecord {
  id: string;
  kind: "main" | "code";
  open: boolean;
  bounds: Bounds | null;
  maximized: boolean;
  /** Null until the window has ever said (the page then opens the latest session). */
  tabs: string[] | null;
  active: string | null;
}

export interface Windows {
  status: "running" | "quitting";
  /** The one in front last comes last. */
  windows: WindowRecord[];
}

export type WindowsEvent =
  | { type: "opened"; window: WindowRecord }
  | { type: "focused"; id: string }
  | { type: "placed"; id: string; bounds: Bounds; maximized: boolean }
  | { type: "tabs"; id: string; tabs: string[]; active: string | null }
  | { type: "closed"; id: string }
  | { type: "quit" };

export const MAIN = "main";
export const MAX_WINDOWS = 10;
const MAX_TABS = 30;

export const newRecord = (id: string, kind: WindowRecord["kind"] = "code"): WindowRecord => ({ id, kind, open: true, bounds: null, maximized: false, tabs: kind === "main" ? null : [], active: null });

const change = (s: Windows, id: string, set: Partial<WindowRecord>): Windows => ({ ...s, windows: s.windows.map((w) => (w.id === id ? { ...w, ...set } : w)) });
const toFront = (s: Windows, w: WindowRecord): Windows => ({ ...s, windows: [...s.windows.filter((x) => x.id !== w.id), w] });

export function transition(s: Windows, ev: WindowsEvent): Windows {
  const known = "id" in ev ? s.windows.find((w) => w.id === ev.id) : undefined;
  if ("id" in ev && !known) return s;
  switch (ev.type) {
    case "opened": {
      // A Code window closed last was kept to come back: a different one opening instead lets it go.
      const windows = s.windows.filter((w) => w.open || w.kind === "main" || w.id === ev.window.id);
      return toFront({ ...s, windows }, { ...ev.window, open: true });
    }
    case "focused":
      return s.windows.at(-1) === known ? s : toFront(s, known!);
    case "placed":
      return change(s, ev.id, { bounds: ev.bounds, maximized: ev.maximized });
    case "tabs":
      return change(s, ev.id, { tabs: ev.tabs, active: ev.active });
    case "closed": {
      // Quitting closes every window: they all come back.
      if (s.status === "quitting" || !known!.open) return s;
      const others = s.windows.some((w) => w.open && w.id !== ev.id);
      // The main window is remembered, for when it's opened again; so is the last one, which is what the next start shows.
      if (known!.kind === "code" && others) return { ...s, windows: s.windows.filter((w) => w.id !== ev.id) };
      return toFront(s, { ...known!, open: false });
    }
    case "quit":
      return { ...s, status: "quitting" };
  }
}

/** The windows to open at a start, or when the app is asked for with none open: those open, else the one closed last. */
export function comingBack(s: Windows): WindowRecord[] {
  const open = s.windows.filter((w) => w.open);
  return open.length ? open : s.windows.slice(-1);
}

/** The window a session is a tab of, the one in front last first. */
export const holding = (s: Windows, session: string): WindowRecord | undefined => s.windows.findLast((w) => w.open && w.tabs?.includes(session));

const SESSION = /^[\w-]{1,64}$/;

/** Tabs as a page or the saved file gives them: session ids, each once; anything else is refused (null). */
export function parseTabs(tabs: unknown, active: unknown): { tabs: string[]; active: string | null } | null {
  if (!Array.isArray(tabs) || tabs.length > MAX_TABS || !tabs.every((x): x is string => typeof x === "string" && SESSION.test(x))) return null;
  const list = [...new Set(tabs)];
  return { tabs: list, active: typeof active === "string" && list.includes(active) ? active : (list[0] ?? null) };
}

const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 100_000;

/** What the saved file (window-state.json) says; one from before there were several windows is the main window's place. */
export function parseSaved(raw: unknown): Windows {
  const empty: Windows = { status: "running", windows: [] };
  if (!raw || typeof raw !== "object") return empty;
  const list: unknown[] = "windows" in raw ? (Array.isArray(raw.windows) ? raw.windows : []) : [{ ...raw, id: MAIN, kind: "main", open: true }];
  const seen = new Set<string>();
  for (const x of list.slice(0, MAX_WINDOWS)) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const kind = o.kind === "main" ? "main" : "code";
    const id = kind === "main" ? MAIN : o.id;
    if (typeof id !== "string" || !SESSION.test(id) || (id === MAIN) !== (kind === "main") || empty.windows.some((w) => w.id === id)) continue;
    const { width, height } = o;
    const bounds = number(o.x) && number(o.y) && number(width) && number(height) && width > 0 && height > 0 ? { x: o.x, y: o.y, width, height } : null;
    const read = parseTabs(o.tabs, o.active);
    // A session is a tab of one window only.
    const tabs = read?.tabs.filter((t) => !seen.has(t));
    tabs?.forEach((t) => seen.add(t));
    empty.windows.push({
      id,
      kind,
      open: o.open === true,
      bounds,
      maximized: o.maximized === true,
      tabs: tabs ?? (kind === "main" ? null : []),
      active: read?.active && tabs?.includes(read.active) ? read.active : (tabs?.[0] ?? null),
    });
  }
  return empty;
}

export const toSave = (s: Windows) => ({ windows: s.windows.map(({ bounds, ...w }) => ({ ...w, ...bounds })) });

/** Bounds that can be seen on one of these screens, or only the size when the screen they were on is gone. */
export function placeOn(bounds: Bounds | null, screens: Bounds[]): Partial<Bounds> {
  if (!bounds) return {};
  const fits = screens.some((a) => bounds.x >= a.x - 50 && bounds.y >= a.y - 50 && bounds.x + 200 <= a.x + a.width && bounds.y + 100 <= a.y + a.height);
  return fits ? bounds : { width: bounds.width, height: bounds.height };
}
