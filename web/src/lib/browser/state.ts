/**
 * What the built-in browser tells its panel and Settings (docs/product/code.md#the-agent-browser): the shapes the main
 * process sends (desktop/src/code/browser.ts) and the page draws. Addresses are already without their secrets, and no
 * cookie, password or page content is ever in here.
 */

export type BrowserProblem = "certificate" | "blocked" | "notFound" | "offline" | "failed";

export interface BrowserTab {
  id: string;
  /** "local": this computer's servers and the project's files, kept in memory only. "web": websites, in the saved profile. */
  kind: "local" | "web";
  title: string;
  url: string;
  loading: boolean;
  audible: boolean;
  muted: boolean;
}

export interface BrowserDownload {
  id: string;
  name: string;
  site: string;
  state: "asking" | "running" | "done" | "failed" | "cancelled";
  received: number;
  /** 0 when the site doesn't say. */
  total: number;
  /** It is there, but the system won't warn before it first runs, as it does for other downloads. */
  unmarked?: boolean;
}

export interface BrowserState {
  project: string;
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The agent opened this page: the Inspector shows its Browser tab. */
  opened?: boolean;
  tabs: BrowserTab[];
  active: string | null;
  kind: BrowserTab["kind"] | null;
  zoom: number;
  problem?: { kind: BrowserProblem; url: string; code: string };
  /** An address the page tried to go to and may not. */
  notice?: string;
  /** `matches` is -1 where the words are there but the system doesn't count them (the native app on macOS). */
  find?: { matches: number; at: number };
  downloads: BrowserDownload[];
  /** The agent used this tab a moment ago; busy while a tool runs in it. */
  agent?: { tab: string; busy: boolean };
  /** The user stopped the agent in this project's browser. It may do nothing there until they let it go on. */
  held: boolean;
  /** This app opens no websites, only this computer's servers and the project's pages (the native app so far). */
  localOnly?: boolean;
  /** The page of the active tab, by the number the native app has it under (src/app-host/web-view.ts). */
  view?: string;
  /** A website that was typed where this app opens none (the native app so far): the panel offers the user's own browser. */
  elsewhere?: string;
  /** A shortcut pressed in the page, for the panel to act on. */
  command?: "address" | "find" | "new-tab";
}

export interface Visit {
  url: string;
  title: string;
  at: number;
}

/** What the address field offers while the user types. */
export interface BrowserSuggestions {
  /** What Enter does with the words as they are. "nothing": an address the browser doesn't open. */
  does: "open" | "search" | "nothing";
  engine: string;
  visits: Visit[];
}

export interface BrowserExtensionInfo {
  id: string;
  name: string;
  version: string;
  /** The user has it switched on. */
  on: boolean;
  /** It is on and couldn't be loaded. */
  failed: boolean;
  /** That was because its files aren't known to be those that the user said yes to. */
  changed: boolean;
  /** What it may read and change: every website, or these, and so many more. */
  everySite: boolean;
  sites: string[];
  more: number;
}

export interface SitePermission {
  site: string;
  permission: string;
  allowed: boolean;
}

export interface BrowserSettingsInfo {
  engine: string;
  engines: { id: string; name: string }[];
  /** Sites agents may use; `project` is its id, `name` what to show (Settings lists every project's). */
  sites: { site: string; always: boolean; project: string; name: string }[];
  permissions: SitePermission[];
}

/** Why a browser's sign-ins can't be imported. */
export type ImportBlock = "appBound" | "keychain" | "safari" | "unreadable" | "empty";
export interface ImportSource {
  id: string;
  name: string;
  blocked: ImportBlock | null;
}
export type ImportLook =
  | { status: "sites"; browser: string; profiles: { id: string; name: string; sites: { site: string; cookies: number }[] }[] }
  | { status: "refused" }
  | { status: "blocked"; reason: ImportBlock };
export type ImportResult = { status: "done"; imported: number; skipped: number } | { status: "refused" } | { status: "blocked"; reason: ImportBlock };

/** The page a script of the agent's is for: its tab, and the address the user saw when they were asked. */
export interface ScriptPage {
  tab: string;
  url: string;
}
