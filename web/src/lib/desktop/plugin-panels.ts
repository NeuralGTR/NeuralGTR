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

const keyOf = (r: PanelRef) => PREFIX + JSON.stringify([r.plugin, r.project?.id ?? "", r.panel]);

function saved(r: PanelRef): unknown {
  try {
    return JSON.parse(localStorage.getItem(keyOf(r)) ?? "null") as unknown;
  } catch {
    return null;
  }
}

/** The result a panel is given when it starts: what it saved the last time, or null. */
export const panelStart = (r: PanelRef): McpAppRef => ({ server: r.plugin, result: { content: [], structuredContent: { state: saved(r) } } });

/** The one tool a panel has: `save_state` with `{ state }`. Anything else is refused. */
export async function panelCall(r: PanelRef, tool: string, args: Record<string, unknown>): Promise<unknown> {
  if (tool !== "save_state") throw new Error(`A panel has no tool ${tool.slice(0, 60)}; it can use save_state.`);
  const text = JSON.stringify(args.state ?? null);
  if (text.length > MAX_PANEL_STATE) throw new Error(`A panel can keep ${MAX_PANEL_STATE} characters.`);
  localStorage.setItem(keyOf(r), text);
  return { content: [] };
}

/** Forgets what the panels of a plugin that was removed kept. */
export function forgetPanels(plugin: string): void {
  const start = `${PREFIX}[${JSON.stringify(plugin)},`;
  for (const k of Object.keys(localStorage)) if (k.startsWith(start)) localStorage.removeItem(k);
}
