import type { McpAppRef } from "@/lib/tools/mcp-apps";

/**
 * What a plugin's panel keeps between visits (docs/product/code.md#panels). Its frame has an origin of its own and so no
 * storage; it may save one JSON value here, on this computer, per place it is shown in. Nobody but the panel reads it.
 */

const PREFIX = "neuralgtr-plugin-panel:";
export const MAX_PANEL_STATE = 100_000;

export interface PanelRef {
  /** The plugin's id, `user:<folder>` or `project:<folder>`. */
  plugin: string;
  /** The panel's id in its plugin.json. */
  panel: string;
  /** The project it is shown in; without one it is in Settings. */
  project?: { id: string; name: string };
}

/** Where they are kept: the page's storage, or the native app's file (desktop/src/app-host/frames.ts). */
export type PanelStore = Pick<Storage, "getItem" | "setItem">;

const keyOf = (r: PanelRef) => PREFIX + JSON.stringify([r.plugin, r.project?.id ?? "", r.panel]);

function saved(r: PanelRef, store: PanelStore): unknown {
  try {
    return JSON.parse(store.getItem(keyOf(r)) ?? "null") as unknown;
  } catch {
    return null;
  }
}

/** The result a panel is given when it starts: what it saved the last time, or null. */
export const panelStart = (r: PanelRef, store: PanelStore = localStorage): McpAppRef => ({ server: r.plugin, result: { content: [], structuredContent: { state: saved(r, store) } } });

/** The one tool a panel has: `save_state` with `{ state }`. Anything else is refused. */
export async function panelCall(r: PanelRef, tool: string, args: Record<string, unknown>, store: PanelStore = localStorage): Promise<unknown> {
  if (tool !== "save_state") throw new Error(`A panel has no tool ${tool.slice(0, 60)}; it can use save_state.`);
  const text = JSON.stringify(args.state ?? null);
  if (text.length > MAX_PANEL_STATE) throw new Error(`A panel can keep ${MAX_PANEL_STATE} characters.`);
  store.setItem(keyOf(r), text);
  return { content: [] };
}

/** Forgets what the panels of a plugin that was removed kept. */
export function forgetPanels(plugin: string): void {
  for (const k of Object.keys(localStorage)) if (panelOf(k, plugin)) localStorage.removeItem(k);
}

/** Whether what is kept under this key is of a panel of the plugin. */
export const panelOf = (key: string, plugin: string): boolean => key.startsWith(`${PREFIX}[${JSON.stringify(plugin)},`);
