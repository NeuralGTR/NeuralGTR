/**
 * The built-in browser's isolated localhost mode (docs/product/code.md#the-agent-browser), the pure part: which pages
 * it may open, the scripts it runs in a page to read it and find what to click, and the panel's requests. browser.ts
 * drives the tabs.
 *
 * This mode is for the user's own work: a dev server on this computer (`localhost`, `127.0.0.1`, `[::1]`,
 * `*.localhost`, any port) or a file inside the project. Websites open in tabs of the other kind, with a profile and
 * rules of their own (browser-web-rules.ts); a tab never changes from one kind to the other.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { isBrowserId, type BrowserId } from "./browser-import-rules.js";
import { SECRET_FIELD_JS, isSearchEngine, type SearchEngine } from "./browser-web-rules.js";

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|[a-z0-9-]+\.localhost)$/i;

/**
 * Whether the agent's browser may show `raw` as its page: http(s) on this computer, or a file inside `root` (both
 * real paths). Returns the URL to load, or null.
 */
export function pageAllowed(raw: string, root: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol === "http:" || u.protocol === "https:") return LOOPBACK.test(u.hostname) ? u.toString() : null;
  if (u.protocol === "file:") {
    let file: string;
    try {
      // Windows' drives too. One on another computer, or with a hidden slash in it, is none here.
      file = fileURLToPath(u);
    } catch {
      return null;
    }
    const rel = path.relative(root, file);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? u.toString() : null;
  }
  return null;
}

/** What the model may type as an address: a bare port or `localhost:3000/x` becomes `http://localhost:…`. */
export function normalizeAddress(raw: string): string {
  const t = raw.trim();
  if (/^\d{2,5}(\/.*)?$/.test(t)) return `http://localhost:${t}`;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(t)) return `http://${t}`;
  return t;
}

/**
 * Runs in the page (an isolated world, so the page's own scripts can't change it): the title, the visible text, and
 * the elements one can click or type into, each numbered with a `data-ngtr-ref` attribute the click and type tools
 * use. Returns JSON.
 */
export const READ_SCRIPT = `(() => {
  const secret = ${SECRET_FIELD_JS};
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const sel = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="menuitem"], [contenteditable="true"], [onclick]';
  const items = [];
  let n = 0;
  for (const el of document.querySelectorAll("[data-ngtr-ref]")) el.removeAttribute("data-ngtr-ref");
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el) || el.disabled) continue;
    const ref = String(++n);
    el.setAttribute("data-ngtr-ref", ref);
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute("aria-label") || (secret(el) ? "" : el.innerText || el.value) || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || "").replace(/\\s+/g, " ").trim().slice(0, 80);
    const type = tag === "input" ? (el.getAttribute("type") || "text") : el.getAttribute("role") || tag;
    items.push("[" + ref + "] " + type + (label ? " " + JSON.stringify(label) : "") + (tag === "a" ? " -> " + el.getAttribute("href") : ""));
    if (items.length >= 200) break;
  }
  const text = (document.body ? document.body.innerText : "").replace(/\\n{3,}/g, "\\n\\n").slice(0, 20000);
  return JSON.stringify({ title: document.title, url: location.href, text, items, pdf: document.contentType === "application/pdf" });
})()`;

/** Runs in the page: the centre of the element to click or type into (by ref, CSS selector or visible text), scrolled into view. */
export function findScript(target: { ref?: string; selector?: string; text?: string }, focus: boolean): string {
  return `(() => {
  const t = ${JSON.stringify(target)};
  let el = null;
  if (t.ref) el = document.querySelector('[data-ngtr-ref="' + CSS.escape(t.ref) + '"]');
  else if (t.selector) { try { el = document.querySelector(t.selector); } catch { return JSON.stringify({ error: "That isn't a valid CSS selector." }); } }
  else if (t.text) {
    const want = t.text.trim().toLowerCase();
    const all = [...document.querySelectorAll('a, button, [role="button"], [role="link"], label, summary, input[type="submit"], input[type="button"]')];
    el = all.find((x) => (x.innerText || x.value || "").trim().toLowerCase() === want) || all.find((x) => (x.innerText || x.value || "").toLowerCase().includes(want)) || null;
  }
  if (!el) return JSON.stringify({ error: "No such element on the page. Read the page again (browser_read) for its current elements." });
  el.scrollIntoView({ block: "center", inline: "center" });
  if (${focus}) el.focus();
  const r = el.getBoundingClientRect();
  return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: el.tagName.toLowerCase() });
})()`;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the browser's view sits in the app window when the Code Inspector's Browser panel shows it: the page's
 * rectangle (CSS pixels) times the page's zoom, cut to the window's content. Null for anything that isn't a
 * rectangle of finite numbers, or that has no area left inside the window.
 */
export function dockRect(raw: unknown, zoom: number, content: { width: number; height: number }): Rect | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = [r.x, r.y, r.width, r.height];
  if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  if (!(zoom > 0 && zoom <= 5)) return null;
  const [x, y, w, h] = (n as number[]).map((v) => v * zoom);
  const left = Math.max(0, Math.round(x));
  const top = Math.max(0, Math.round(y));
  const right = Math.min(content.width, Math.round(x + w));
  const bottom = Math.min(content.height, Math.round(y + h));
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** What the Browser panel asks of the main process (`code:browser-view`). */
export type ViewOp =
  | { op: "state" | "undock" | "back" | "forward" | "reload" | "stop" | "close" | "find-stop" | "mute" }
  | { op: "dock"; rect: unknown }
  | { op: "open"; url: string; newTab: boolean }
  | { op: "select" | "close-tab"; tab: string }
  | { op: "find"; text: string; back: boolean; next: boolean }
  | { op: "zoom"; to: "in" | "out" | "reset" }
  | { op: "history" | "suggest"; query: string }
  | { op: "history-clear" | "clear" | "settings" | "import-sources" | "extensions" | "extension-add" }
  | { op: "engine"; engine: SearchEngine }
  | { op: "forget-site"; site: string; project?: string }
  | { op: "agent"; on: boolean }
  | { op: "forget-permission"; site: string; permission: string }
  | { op: "download-show" | "download-cancel"; id: string }
  | { op: "extension-remove"; id: string }
  | { op: "extension-switch"; id: string; on: boolean }
  | { op: "import-look"; browser: BrowserId }
  | { op: "import"; browser: BrowserId; profile: string; sites: string[] };

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);

/** The panel's request, checked where it enters; null for anything else. */
export function parseViewOp(a: Record<string, unknown>): ViewOp | null {
  const id = text(a.id, 64);
  const tab = text(a.tab, 64);
  const site = text(a.site, 2048);
  switch (a.op) {
    case "state":
    case "undock":
    case "back":
    case "forward":
    case "reload":
    case "stop":
    case "close":
    case "find-stop":
    case "mute":
    case "history-clear":
    case "clear":
    case "settings":
    case "import-sources":
    case "extensions":
    case "extension-add":
      return { op: a.op };
    case "dock":
      return { op: "dock", rect: a.rect };
    case "open": {
      const url = text(a.url, 8192);
      return url === null ? null : { op: "open", url, newTab: a.newTab === true };
    }
    case "select":
    case "close-tab":
      return tab ? { op: a.op, tab } : null;
    case "find": {
      const words = text(a.text, 500);
      return words ? { op: "find", text: words, back: a.back === true, next: a.next === true } : null;
    }
    case "zoom":
      return a.to === "in" || a.to === "out" || a.to === "reset" ? { op: "zoom", to: a.to } : null;
    case "history":
    case "suggest":
      return { op: a.op, query: text(a.query, 500) ?? "" };
    case "engine":
      return isSearchEngine(a.engine) ? { op: "engine", engine: a.engine } : null;
    case "forget-site": {
      const project = text(a.of, 200);
      return site ? { op: "forget-site", site, ...(project ? { project } : {}) } : null;
    }
    case "agent":
      return typeof a.on === "boolean" ? { op: "agent", on: a.on } : null;
    case "forget-permission": {
      const permission = text(a.permission, 40);
      return site && permission ? { op: "forget-permission", site, permission } : null;
    }
    case "download-show":
    case "download-cancel":
    case "extension-remove":
      return id ? { op: a.op, id } : null;
    case "extension-switch":
      return id && typeof a.on === "boolean" ? { op: "extension-switch", id, on: a.on } : null;
    case "import-look":
      return isBrowserId(a.browser) ? { op: "import-look", browser: a.browser } : null;
    case "import": {
      const profile = text(a.profile, 200);
      const sites = Array.isArray(a.sites) && a.sites.length <= 100 && a.sites.every((x) => typeof x === "string" && x.length <= 253) ? (a.sites as string[]) : null;
      return isBrowserId(a.browser) && profile && sites ? { op: "import", browser: a.browser, profile, sites } : null;
    }
    default:
      return null;
  }
}
