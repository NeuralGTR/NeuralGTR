/**
 * What the app's own code finds around it in the desktop window, for running it without one (headless.ts;
 * docs/product/desktop-core.md#chats-settings-and-accounts): storage in a file, requests to the app's own server only,
 * and the calls to the main process. There is nothing to draw on and nothing to press.
 */

import type { Bridge } from "@/lib/desktop/desktop-bridge";

import { eventSourceOver } from "./event-source";
import { openStorage, storageOver } from "./storage";

/** The window's own address (desktop/src/main.ts). */
const ORIGIN = "neuralgtr://app";

export interface PageOptions {
  /** The file everything is kept in. */
  file: string;
  /** Answers a request to the app's own server: a path and its query. */
  request: (path: string, init: RequestInit) => Promise<Response>;
  bridge: Bridge;
  /** The languages to show dates and numbers in, the first one first. */
  languages: string[];
  /** The page asked to start again: signed in or out. Nothing after this reaches it. */
  reload: () => void;
  /** Why nothing can be saved now, and null when it can again. */
  unsaved?: (error: string | null) => void;
}

/** Makes this process a page. Once per process (a worker of its own); returns what ends it. */
export function becomePage(o: PageOptions): { close(): void } {
  const kept = openStorage(o.file, o.unsaved);
  const events = new EventTarget();
  const visible = new EventTarget();
  const cookies = new Map<string, string>();
  const location = Object.assign(new URL(`${ORIGIN}/app`), { reload: o.reload, replace: o.reload, assign: o.reload });
  Object.defineProperty(location, "origin", { value: ORIGIN });

  /** As the window's own policy has it: its server, and data it made itself. Any other address goes through the server. */
  const request: typeof fetch = async (input, init) => {
    const asked = input instanceof Request ? input : null;
    const url = new URL(asked ? asked.url : String(input), location.href);
    if (url.protocol === "data:" || url.protocol === "blob:") return nodeFetch(url, init);
    if (url.protocol !== location.protocol || url.host !== location.host) throw new TypeError("Failed to fetch");
    return o.request(url.pathname + url.search, { ...init });
  };

  const document = {
    visibilityState: "visible",
    referrer: "",
    hasFocus: () => true,
    addEventListener: visible.addEventListener.bind(visible),
    removeEventListener: visible.removeEventListener.bind(visible),
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: { hasAttribute: (name: string) => name === "data-desktop", dataset: {}, lang: o.languages[0] },
    get cookie() {
      return [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      const [name, value] = line.split(";")[0].split("=");
      if (/max-age=0\b/i.test(line)) cookies.delete(name.trim());
      else cookies.set(name.trim(), value ?? "");
    },
  };

  const page: Record<string, unknown> = {
    window: globalThis,
    location,
    document,
    navigator: { language: o.languages[0], languages: o.languages, onLine: true, userAgent: "NeuralGTR" },
    localStorage: kept.local,
    sessionStorage: storageOver(new Map()),
    indexedDB: kept.indexedDB,
    fetch: request,
    EventSource: eventSourceOver(request),
    isSecureContext: true,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    postMessage: () => undefined,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    neuralgtrDesktop: Object.freeze(o.bridge),
  };
  const nodeFetch = globalThis.fetch;
  for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
  return { close: kept.close };
}
