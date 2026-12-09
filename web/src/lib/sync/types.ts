/** Account sync (docs/product/sync.md): what the browser and /api/sync exchange. */

/**
 * `code-session`: a Code session's compact transcript, written by the computer it runs on (lib/sync/code-sessions.ts).
 * `preferences` (id "preferences"): the theme and Code's settings (lib/sync/preferences.ts). Each is pulled only by
 * clients that ask for it (`OPT_IN`), so apps from before it never read it as something else, or delete it as unknown.
 */
export const SYNC_KINDS = ["conversation", "project", "memory", "settings", "code-session", "preferences"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** Kinds a pull includes only when asked, by the query parameter that asks for each. */
export const OPT_IN = { "code-session": "code", preferences: "prefs" } as const satisfies Partial<Record<SyncKind, string>>;

/** One synced thing: a chat, a project, a memory, the settings (id "settings"), a Code session or the preferences. */
export interface SyncItem {
  kind: SyncKind;
  id: string;
  /** When the browser saw this version change (ms). The newest stamp wins. */
  stamp: number;
  deleted?: boolean;
  /** The item as the app stores it; absent when deleted. */
  data?: unknown;
}

/** GET /api/sync?since=REV(&code=1&prefs=1) */
export interface PullResponse {
  rev: number;
  items: SyncItem[];
  /** More changes than fit in one answer: ask again with `since` = `rev`. */
  more: boolean;
}

/** POST /api/sync {changes} */
export interface PushResponse {
  rev: number;
  /** Changes the server refused because it has a newer version, with that version. */
  rejected: SyncItem[];
}

export const ID_PATTERN = /^[\w.-]{1,100}$/;
