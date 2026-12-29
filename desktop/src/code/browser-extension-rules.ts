/**
 * Extensions in the built-in browser (docs/product/code.md#extensions-in-the-browser), the pure part: what a manifest
 * asks for, in the words the approval question shows, and what won't work since the browser has only part of Chrome's
 * extension APIs.
 */

/** What extensions can do where they run. */
export interface ExtensionPlace {
  /** Permissions that do something. */
  permissions: ReadonlySet<string>;
  /** Manifest versions that run. */
  versions: readonly number[];
}
/** Electron's (https://www.electronjs.org/docs/latest/api/extensions). */
export const ELECTRON_HAS: ExtensionPlace = { permissions: new Set(["activeTab", "management", "scripting", "storage", "tabs", "unlimitedStorage"]), versions: [2, 3] };
/** The native app's browser engine's (`PERMISSIONS` in app/browser/src/extensions.rs). */
export const ENGINE_HAS: ExtensionPlace = { permissions: new Set(["alarms", "declarativeNetRequest", "declarativeNetRequestWithHostAccess", "scripting", "storage", "unlimitedStorage"]), versions: [3] };

/** Manifest parts with no place in this browser: there is no toolbar, menu, side panel or new-tab page to put them in. */
const NO_PLACE = ["action", "browser_action", "page_action", "options_page", "options_ui", "side_panel", "chrome_url_overrides", "omnibox", "commands", "externally_connectable"];

export interface ExtensionFacts {
  name: string;
  version: string;
  /** The sites it reads and changes, as its match patterns; `everySite` when one of them covers the web. */
  hosts: string[];
  everySite: boolean;
  /** It can block what websites load. That needs no right to a site. */
  blocks: boolean;
  /** What it asks for or declares that does nothing here. */
  missing: string[];
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isPattern = (s: string) => s === "<all_urls>" || /^(\*|https?|wss?|file|ftp):\/\//.test(s);

/** A manifest's facts, or why it can't be used. `message` looks a `__MSG_name__` up in the extension's own words. */
export function readManifest(raw: unknown, message: (key: string) => string | undefined, place: ExtensionPlace = ELECTRON_HAS): ExtensionFacts | { error: "manifest" | "theme" | "old" } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "manifest" };
  const m = raw as Record<string, unknown>;
  if (m.theme) return { error: "theme" };
  if (m.manifest_version !== 3 && m.manifest_version !== 2) return { error: "manifest" };
  if (!place.versions.includes(m.manifest_version)) return { error: "old" };
  if (typeof m.name !== "string" || typeof m.version !== "string" || !/^\d+(\.\d+){0,3}$/.test(m.version)) return { error: "manifest" };
  const name = m.name.replace(/^__MSG_(\w+)__$/, (all, k: string) => message(k) ?? all).trim();
  if (!name) return { error: "manifest" };
  const wanted = [...strings(m.permissions), ...strings(m.optional_permissions)];
  const scripts = Array.isArray(m.content_scripts) ? (m.content_scripts as unknown[]).flatMap((c) => strings((c as { matches?: unknown } | null)?.matches)) : [];
  const hosts = [...new Set([...wanted.filter(isPattern), ...strings(m.host_permissions), ...strings(m.optional_host_permissions), ...scripts])];
  const blocks = wanted.some((p) => p === "declarativeNetRequest" || p === "declarativeNetRequestWithHostAccess") && place.permissions.has("declarativeNetRequest");
  return {
    name,
    version: m.version,
    hosts,
    everySite: hosts.some((h) => h === "<all_urls>" || /^(\*|https?):\/\/(\*|\*\.(com|org|net))\//.test(h)),
    blocks,
    missing: [...new Set([...wanted.filter((p) => !isPattern(p) && !place.permissions.has(p)), ...NO_PLACE.filter((k) => m[k] !== undefined), ...(m.declarative_net_request !== undefined && !blocks ? ["declarative_net_request"] : [])])],
  };
}
