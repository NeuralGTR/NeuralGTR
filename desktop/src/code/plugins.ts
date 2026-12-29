/**
 * Plugins (docs/product/code.md#plugins): a folder with a `plugin.json` that adds to NeuralGTR Code and the app's
 * look, in two parts:
 *
 * - **Hook points** in the agent loop: a `hooks.js` with functions named after typed points (`sessionStart`,
 *   `systemPrompt`, `modelRequest`, `permission`, `beforeTool`, `afterTool`, `turnEnd`). They run in the agent host's QuickJS engine (web/src/lib/agent/plugins.ts),
 *   with no file system, network or process: they get the event as JSON and return a typed answer, nothing else.
 * - **UI**: themes (the app's color tokens) and slots: prompt buttons in the Code composer, `/` commands, text in the
 *   Inspector, and panels, whose page runs in a sandboxed frame with no network and no way into the app
 *   (web/src/components/code/plugin-panel.tsx).
 *
 * Yours live in `~/.neuralgtr/plugins/<name>/`, a project's in its `.neuralgtr/plugins/<name>/`. Every plugin, yours
 * too, does nothing until you approve it in a native dialog (trust.ts), and any change to its files asks again.
 * plugin-install.ts puts one there from npm or a git repository.
 *
 * Plain Node (no Electron): read and checked here, approved in host.ts.
 */

import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PluginAdds, PluginSlot, PluginSource, PluginTheme } from "@/lib/agent/plugins";
import { translator } from "../i18n.js";
import { fillCommand, type CommandRun } from "./skills.js";

const say = translator("desktop.plugins");

export const HOOK_POINTS = ["sessionStart", "systemPrompt", "modelRequest", "permission", "beforeTool", "afterTool", "turnEnd"] as const;

/** The app's color tokens a theme may set (web/src/app/globals.css). */
export const THEME_TOKENS = ["backdrop", "background", "foreground", "sidebar", "surface", "hover", "border", "muted", "accent", "accent-foreground", "accent-ink", "accent-soft", "danger", "code"] as const;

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
  /** The panels' pages, by file name. */
  pages: Map<string, string>;
  /** Over plugin.json, the hooks file and the panels' pages: what an approval is for. */
  hash: string;
  /** Where it was installed from; only yours can be installed, a project's comes with the project. */
  source?: PluginSource;
  error?: string;
}

export class ManifestError extends Error {}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const MAX_PANELS = 5;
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
    if (sl.slot === "command") {
      only(sl, ["slot", "name", "description", "prompt"], `slots[${i}]`);
      const name = text(sl.name, `slots[${i}].name`, 40)!;
      if (!SLUG.test(name)) throw new ManifestError(`slots[${i}].name: lowercase letters, digits and dashes only.`);
      const prompt = text(sl.prompt, `slots[${i}].prompt`, 20_000)!;
      // A custom command's `!` blocks run in a shell; a plugin runs none.
      if (fillCommand(prompt, "").blocks.length) throw new ManifestError(`slots[${i}].prompt can't have !\`…\` blocks: a plugin runs no commands.`);
      return { slot: "command", name, description: text(sl.description, `slots[${i}].description`, 200)!, prompt };
    }
    if (sl.slot === "panel") {
      only(sl, ["slot", "id", "title", "file", "place"], `slots[${i}]`);
      const id = text(sl.id, `slots[${i}].id`, 40)!;
      if (!SLUG.test(id)) throw new ManifestError(`slots[${i}].id: lowercase letters, digits and dashes only.`);
      const file = text(sl.file, `slots[${i}].file`, 100)!;
      if (!/^[\w-][\w.-]*\.html$/.test(file)) throw new ManifestError(`slots[${i}].file must be an .html file in the plugin's folder.`);
      const place = sl.place ?? "inspector";
      if (place !== "inspector" && place !== "settings") throw new ManifestError(`slots[${i}].place must be "inspector" or "settings".`);
      return { slot: "panel", id, title: text(sl.title, `slots[${i}].title`, 40)!, file, place };
    }
    throw new ManifestError(`slots[${i}].slot must be "composer", "inspector", "command" or "panel".`);
  });
  for (const key of ["command", "panel"] as const) {
    const ids = slots.flatMap((s) => (s.slot === key ? [s.slot === "command" ? s.name : s.slot === "panel" ? s.id : ""] : []));
    if (new Set(ids).size !== ids.length) throw new ManifestError(`Two ${key} slots have the same name.`);
  }
  if (slots.filter((s) => s.slot === "panel").length > MAX_PANELS) throw new ManifestError(`At most ${MAX_PANELS} panels.`);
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

export const MAX_MANIFEST_BYTES = 1_000_000;
export const MAX_HOOKS_BYTES = 200_000;
export const MAX_PAGE_BYTES = 1_000_000;
/** In an installed plugin's folder: where it came from (plugin-install.ts). */
export const SOURCE_FILE = ".source.json";

/** Every file of a plugin that is read: nothing else in its folder counts, or is installed. */
export const pluginFiles = (m: PluginManifest): { name: string; max: number }[] => [
  ...(m.hooks ? [{ name: m.hooks, max: MAX_HOOKS_BYTES }] : []),
  ...[...new Set(m.slots.flatMap((s) => (s.slot === "panel" ? [s.file] : [])))].map((name) => ({ name, max: MAX_PAGE_BYTES })),
];

/**
 * A plugin's parts from its files' texts, wherever they are (its folder, or a download not on disk yet), so what is
 * approved before an install is what is read after it. `read` gives null for a file that isn't there.
 */
export async function readPlugin(source: string, read: (name: string) => Promise<string | null>): Promise<Pick<Plugin, "manifest" | "hooks" | "pages" | "hash" | "error">> {
  const h = createHash("sha256").update(source);
  const pages = new Map<string, string>();
  try {
    const manifest = parseManifest(source);
    let hooks: string | null = null;
    for (const f of pluginFiles(manifest)) {
      const body = await read(f.name);
      if (body === null) throw new ManifestError(`${f.name} isn't in the plugin's folder.`);
      if (Buffer.byteLength(body) > f.max) throw new ManifestError(`${f.name} is bigger than ${f.max / 1000} KB.`);
      if (f.name === manifest.hooks) h.update("\0").update((hooks = body));
      else {
        // A digest of fixed length per page, so text can't move from one file to the next under the same hash.
        h.update("\0").update(f.name).update("\0").update(createHash("sha256").update(body).digest());
        pages.set(f.name, body);
      }
    }
    return { manifest, hooks, pages, hash: h.digest("hex") };
  } catch (e) {
    return { manifest: null, hooks: null, pages, hash: h.digest("hex"), error: e instanceof Error ? e.message : String(e) };
  }
}

const dict = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** An installed plugin's `.source.json`, or undefined when it isn't one of ours. */
export function readSource(raw: string): PluginSource | undefined {
  let o: Record<string, unknown>;
  try {
    o = dict(JSON.parse(raw));
  } catch {
    return undefined;
  }
  const s = (k: string) => (typeof o[k] === "string" && (o[k] as string).length <= 600 ? (o[k] as string) : "");
  if (o.kind === "npm" && s("name") && s("version") && s("integrity")) return { kind: "npm", name: s("name"), version: s("version"), integrity: s("integrity") };
  if (o.kind === "git" && s("url") && s("commit")) return { kind: "git", url: s("url"), commit: s("commit"), ...(s("ref") ? { ref: s("ref") } : {}) };
  return undefined;
}

async function loadOne(scope: Plugin["scope"], dir: string, name: string): Promise<Plugin | null> {
  const folder = path.join(dir, name);
  const read = async (file: string, max: number): Promise<string | null> => {
    const at = path.join(folder, file);
    const s = await lstat(at).catch(() => null);
    // A link could show a file from elsewhere on the computer as a part of the plugin.
    if (!s?.isFile()) return null;
    if (s.size > max) throw new ManifestError(`${file} is bigger than ${max / 1000} KB.`);
    return readFile(at, "utf8");
  };
  const source = await read("plugin.json", MAX_MANIFEST_BYTES).catch(() => null);
  if (source === null) return null; // a folder without a plugin.json isn't a plugin
  const from = scope === "user" ? readSource((await read(SOURCE_FILE, 10_000).catch(() => null)) ?? "") : undefined;
  return { id: `${scope}:${name}`, scope, dir: folder, ...(await readPlugin(source, (file) => read(file, MAX_PAGE_BYTES))), ...(from ? { source: from } : {}) };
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

/** The hook points a plugin's hooks file has functions for. */
const hookPoints = (p: Pick<Plugin, "hooks">) => (p.hooks ? HOOK_POINTS.filter((pt) => new RegExp(`\\b${pt}\\b`).test(p.hooks!)) : []);

/** The name a plugin's command has in the `/` menu: always with the plugin's folder in front, so it can't pass for another. */
const commandName = (p: Pick<Plugin, "dir">, name: string) => `${path.basename(p.dir).toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}:${name}`;

/** What a plugin adds, by name: shown before it is turned on too. */
export function pluginAdds(p: Pick<Plugin, "manifest" | "hooks" | "dir">): PluginAdds {
  const slots = p.manifest?.slots ?? [];
  return {
    hooks: hookPoints(p),
    themes: p.manifest?.themes.map((t) => t.name) ?? [],
    buttons: slots.flatMap((s) => (s.slot === "composer" ? [s.label] : [])),
    commands: slots.flatMap((s) => (s.slot === "command" ? [commandName(p, s.name)] : [])),
    panels: slots.flatMap((s) => (s.slot === "panel" || s.slot === "inspector" ? [s.title] : [])),
  };
}

/** The commands of turned-on plugins, as the `/` menu lists them. */
export const pluginCommands = (on: readonly Plugin[]) =>
  on.flatMap((p) => (p.manifest?.slots ?? []).flatMap((s) => (s.slot === "command" ? [{ name: commandName(p, s.name), description: s.description, source: "plugin" as const }] : [])));

/** A turned-on plugin's command with what the user typed, or null when none of them has it. */
export function pluginCommand(on: readonly Plugin[], name: string, args: string): CommandRun | null {
  for (const p of on) for (const s of p.manifest?.slots ?? []) if (s.slot === "command" && commandName(p, s.name) === name) return { prompt: fillCommand(s.prompt, args).text };
  return null;
}

/** What the approval dialog says a plugin does. */
export function pluginSummary(p: Pick<Plugin, "manifest" | "hooks" | "dir">): string {
  const m = p.manifest!;
  const points = hookPoints(p);
  const line = (s: PluginSlot) =>
    s.slot === "composer"
      ? say("composerButton", { label: s.label })
      : s.slot === "command"
        ? say("command", { name: commandName(p, s.name), description: s.description })
        : s.slot === "panel"
          ? say("panel", { title: s.title, place: s.place })
          : say("inspectorPanel", { title: s.title });
  const lines = [
    m.description ?? "",
    points.length ? say("hooks", { points: points.join(", "), file: m.hooks ?? "" }) : "",
    m.themes.length ? say("themes", { names: m.themes.map((t) => t.name).join(", ") }) : "",
    m.slots.length ? `• ${m.slots.map(line).join("\n• ")}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}
