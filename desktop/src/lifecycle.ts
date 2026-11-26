/**
 * Whether the app keeps running without a window (docs/product/agent-host.md#decisions, decision 2): closing the last
 * window leaves Code's running turns and automations going, with the app in the tray (and the Dock on macOS); it
 * quits when the last turn ends and no automation is waiting, unless it is macOS, where an app stays open with no
 * windows as usual. Quitting from the tray or the menu stops running turns. Pure (web/AGENTS.md#lifecycles-are-state-machines);
 * main.ts is the driver.
 */

export type Life =
  | { status: "open"; mac: boolean; running: number; automations: number }
  /** No window: kept for running turns or automations (or, on macOS, because apps stay open). */
  | { status: "background"; mac: boolean; running: number; automations: number }
  | { status: "quitting" };

export type LifeEvent =
  | { type: "window-opened" }
  | { type: "windows-closed" }
  /** Code turns running now, and automations turned on. */
  | { type: "work"; running: number; automations: number }
  | { type: "quit" };

export type Effect = "quit";

export const startLife = (mac: boolean): Life => ({ status: "open", mac, running: 0, automations: 0 });

/** No window and nothing to keep the app for. */
const idle = (s: Extract<Life, { status: "background" }>) => !s.mac && s.running === 0 && s.automations === 0;

export function transition(s: Life, ev: LifeEvent): { state: Life; effects: Effect[] } {
  const same = { state: s, effects: [] as Effect[] };
  if (s.status === "quitting") return same;
  switch (ev.type) {
    case "quit":
      return { state: { status: "quitting" }, effects: ["quit"] };
    case "window-opened":
      return s.status === "open" ? same : { state: { ...s, status: "open" }, effects: [] };
    case "windows-closed": {
      if (s.status === "background") return same;
      const next = { ...s, status: "background" as const };
      return idle(next) ? { state: { status: "quitting" }, effects: ["quit"] } : { state: next, effects: [] };
    }
    case "work": {
      if (s.running === ev.running && s.automations === ev.automations) return same;
      const next = { ...s, running: ev.running, automations: ev.automations };
      return next.status === "background" && idle(next) ? { state: { status: "quitting" }, effects: ["quit"] } : { state: next, effects: [] };
    }
  }
}

/** What the tray shows: null hides it. Shown while turns run, and without a window while automations wait. */
export function trayLabel(s: Life): string | null {
  if (s.status === "quitting") return null;
  if (s.running > 0) return s.running === 1 ? "1 Code turn running" : `${s.running} Code turns running`;
  if (s.status === "background" && s.automations > 0) return s.automations === 1 ? "1 automation on" : `${s.automations} automations on`;
  return null;
}

/** The Dock badge on macOS: the number of running turns, or nothing. */
export const dockBadge = (s: Life): string => (s.status !== "quitting" && s.running > 0 ? String(s.running) : "");
