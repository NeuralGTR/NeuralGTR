/**
 * Plugins (docs/product/desktop.md#plugins): a folder with a `plugin.json` that adds to NeuralGTR Code and the app's
 * look, in two parts:
 *
 * - **Hook points** in the agent loop: a `hooks.js` with functions named after typed points (`sessionStart`,
 *   `systemPrompt`, `modelRequest`, `permission`, `beforeTool`, `afterTool`, `turnEnd`). They run in the agent host's QuickJS engine (web/src/lib/agent/plugins.ts),
 *   with no file system, network or process: they get the event as JSON and return a typed answer, nothing else.
 * - **UI**: themes (the app's color tokens) and slots (prompt buttons in the Code composer, panels in the Inspector).
 *
 * Yours live in `~/.neuralgtr/plugins/<name>/`, a project's in its `.neuralgtr/plugins/<name>/`. Every plugin, yours
 * too, does nothing until you approve it in a native dialog (trust.ts), and any change to its files asks again.
 *
 * Plain Node (no Electron): read and checked here, approved in host.ts.
 */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const HOOK_POINTS = ["sessionStart", "systemPrompt", "modelRequest", "permission", "beforeTool", "afterTool", "turnEnd"] as const;

/** The app's color tokens a theme may set (web/src/app/globals.css). */
export const THEME_TOKENS = ["backdrop", "background", "foreground", "sidebar", "surface", "hover", "border", "muted", "accent", "accent-foreground", "accent-ink", "accent-soft", "danger", "code"] as const;

export interface PluginTheme {
  id: string;
  name: string;
  /** The built-in theme it starts from; tokens it doesn't set keep that theme's colors. */
  base: "light" | "dark";
  colors: Partial<Record<(typeof THEME_TOKENS)[number], string>>;
}

export type PluginSlot = { slot: "composer"; label: string; prompt: string } | { slot: "inspector"; title: string; markdown: string };

export interface PluginManifest {
  name: string;
  version?: string;
  description?: string;
  /** The hooks file, in the plugin's folder. */
  hooks?: string;
  themes: PluginTheme[];
  slots: PluginSlot[];
}

export interface Plugin {
  /** `<scope>:<folder name>`. */
  id: string;
  scope: "user" | "project";
  dir: string;
  manifest: PluginManifest | null;
  /** The hooks file's text. */
  hooks: string | null;
  /** Over plugin.json and the hooks file: what an approval is for. */
  hash: string;
  error?: string;
}

class ManifestError extends Error {}

const COLOR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\(\s*[\d.%\s,/]+\))$/;

const text = (v: unknown, what: string, max: number, optional = false): string | undefined => {
  if (v === undefined && optional) return undefined;
  if (typeof v !== "string" || !v.trim() || v.length > max) throw new ManifestError(`${what} must be text of up to ${max} characters.`);
  return v.trim();
};

const list = (v: unknown, what: string, max: number): unknown[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new ManifestError(`${what} must be a list of at most ${max}.`);
  return v;
};

const object = (v: unknown, what: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ManifestError(`${what} must be an object.`);
  return v as Record<string, unknown>;
};

const only = (o: Record<string, unknown>, keys: string[], what: string) => {
  const extra = Object.keys(o).find((k) => !keys.includes(k));
  if (extra) throw new ManifestError(`${what}: unknown key "${extra}".`);
};

/** A plugin.json's text, checked; throws naming the first problem. */
export function parseManifest(source: string): PluginManifest {
  let v: unknown;
  try {
    v = JSON.parse(source);
  } catch {
    throw new ManifestError("plugin.json is not valid JSON.");
  }
  const o = object(v, "plugin.json");
  only(o, ["name", "version", "description", "hooks", "themes", "slots"], "plugin.json");
  const hooks = text(o.hooks, "hooks", 100, true);
  if (hooks !== undefined && !/^[\w-][\w.-]*\.js$/.test(hooks)) throw new ManifestError("hooks must be a .js file in the plugin's folder.");
  const themes = list(o.themes, "themes", 10).map((t, i): PluginTheme => {
    const th = object(t, `themes[${i}]`);
    only(th, ["id", "name", "base", "colors"], `themes[${i}]`);
    const id = text(th.id, `themes[${i}].id`, 40)!;
    if (!/^[a-z0-9-]+$/.test(id)) throw new ManifestError(`themes[${i}].id: lowercase letters, digits and dashes only.`);
    if (th.base !== "light" && th.base !== "dark") throw new ManifestError(`themes[${i}].base must be "light" or "dark".`);
    const colors = object(th.colors, `themes[${i}].colors`);
    for (const [k, c] of Object.entries(colors)) {
      if (!(THEME_TOKENS as readonly string[]).includes(k)) throw new ManifestError(`themes[${i}].colors: "${k}" isn't a color the app has (${THEME_TOKENS.join(", ")}).`);
      if (typeof c !== "string" || !COLOR.test(c.trim())) throw new ManifestError(`themes[${i}].colors.${k}: a color like #1e1e2e or rgb(30 30 46).`);
    }
    return { id, name: text(th.name, `themes[${i}].name`, 40)!, base: th.base, colors: Object.fromEntries(Object.entries(colors).map(([k, c]) => [k, String(c).trim()])) };
  });
  const slots = list(o.slots, "slots", 20).map((s, i): PluginSlot => {
    const sl = object(s, `slots[${i}]`);
    if (sl.slot === "composer") {
      only(sl, ["slot", "label", "prompt"], `slots[${i}]`);
      return { slot: "composer", label: text(sl.label, `slots[${i}].label`, 40)!, prompt: text(sl.prompt, `slots[${i}].prompt`, 4000)! };
    }
    if (sl.slot === "inspector") {
      only(sl, ["slot", "title", "markdown"], `slots[${i}]`);
      return { slot: "inspector", title: text(sl.title, `slots[${i}].title`, 40)!, markdown: text(sl.markdown, `slots[${i}].markdown`, 20_000)! };
    }
    throw new ManifestError(`slots[${i}].slot must be "composer" or "inspector".`);
  });
  return {
    name: text(o.name, "name", 60)!,
    version: text(o.version, "version", 30, true),
    description: text(o.description, "description", 300, true),
    hooks,
    themes,
    slots,
  };
}

export const userPluginsDir = (home = os.homedir()) => path.join(home, ".neuralgtr", "plugins");
export const projectPluginsDir = (root: string) => path.join(root, ".neuralgtr", "plugins");

const MAX_HOOKS_BYTES = 200_000;

async function loadOne(scope: Plugin["scope"], dir: string, name: string): Promise<Plugin | null> {
  const folder = path.join(dir, name);
  let source: string;
  try {
    source = await readFile(path.join(folder, "plugin.json"), "utf8");
  } catch {
    return null; // a folder without a plugin.json isn't a plugin
  }
  const h = createHash("sha256").update(source);
  const base = { id: `${scope}:${name}`, scope, dir: folder };
  try {
    const manifest = parseManifest(source);
    let hooks: string | null = null;
    if (manifest.hooks) {
      hooks = await readFile(path.join(folder, manifest.hooks), "utf8").catch(() => {
        throw new ManifestError(`${manifest.hooks} isn't in the plugin's folder.`);
      });
      if (hooks.length > MAX_HOOKS_BYTES) throw new ManifestError(`${manifest.hooks} is bigger than ${MAX_HOOKS_BYTES / 1000} KB.`);
      h.update("\0").update(hooks);
    }
    return { ...base, manifest, hooks, hash: h.digest("hex") };
  } catch (e) {
    return { ...base, manifest: null, hooks: null, hash: h.digest("hex"), error: e instanceof Error ? e.message : String(e) };
  }
}

/** Your plugins, then the project's (when a root is given), each folder with a plugin.json, sorted by name. */
export async function loadPlugins(root: string | null, home = os.homedir()): Promise<Plugin[]> {
  const out: Plugin[] = [];
  const dirs: [Plugin["scope"], string][] = [["user", userPluginsDir(home)], ...(root ? [["project", projectPluginsDir(root)] as [Plugin["scope"], string]] : [])];
  for (const [scope, dir] of dirs) {
    const names = await readdir(dir, { withFileTypes: true }).then(
      (es) => es.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort().slice(0, 50),
      () => [] as string[],
    );
    for (const n of names) {
      const p = await loadOne(scope, dir, n);
      if (p) out.push(p);
    }
  }
  return out;
}

/** What the approval dialog says a plugin does. */
export function pluginSummary(p: Plugin): string {
  const m = p.manifest!;
  const points = p.hooks ? HOOK_POINTS.filter((pt) => new RegExp(`\\b${pt}\\b`).test(p.hooks!)) : [];
  const lines = [
    m.description ?? "",
    points.length ? `• Hooks in the agent loop: ${points.join(", ")} (${m.hooks}). They run in an isolated engine with no files, network or commands, and can add to the agent's instructions, tune model requests, refuse or block a tool call (never approve one), add notes to questions and results, and ask it to keep going.` : "",
    m.themes.length ? `• Themes: ${m.themes.map((t) => t.name).join(", ")}` : "",
    m.slots.length ? `• ${m.slots.map((s) => (s.slot === "composer" ? `Composer button "${s.label}"` : `Inspector panel "${s.title}"`)).join("\n• ")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}
