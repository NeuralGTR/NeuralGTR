/** Account sync (docs/product/sync.md): what the browser and /api/sync exchange. */

/**
 * `code-session`: a Code session's compact transcript, written by the computer it runs on (lib/sync/code-sessions.ts).
 * `preferences` (id "preferences"): the theme and Code's settings (lib/sync/preferences.ts). Each is pulled only by
 * clients that ask for it (`OPT_IN`), so apps from before it never read it as something else, or delete it as unknown.
 * `knowledge`: a knowledge base and its list of documents, asked for the same way. `knowledge-text`: one document's
 * text, sent and read by id (lib/knowledge/sync.ts) and never part of a pull: it can be megabytes and never changes.
 */
export const SYNC_KINDS = ["conversation", "project", "memory", "settings", "code-session", "preferences", "knowledge", "knowledge-text"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** Kinds a pull includes only when asked, by the query parameter that asks for each. */
export const OPT_IN = { "code-session": "code", preferences: "prefs", knowledge: "kb" } as const satisfies Partial<Record<SyncKind, string>>;

/** One synced thing: a chat, a project, a memory, the settings (id "settings"), a Code session, the preferences, a knowledge base or one of its texts. */
export interface SyncItem {
  kind: SyncKind;
  id: string;
  /** When the browser saw this version change (ms). The newest stamp wins. */
  stamp: number;
  deleted?: boolean;
  /** The item as the app stores it; absent when deleted. */
  data?: unknown;
}

/** GET /api/sync?since=REV(&code=1&prefs=1&kb=1) */
export interface PullResponse {
  rev: number;
  items: SyncItem[];
  /** More changes than fit in one answer: ask again with `since` = `rev`. */
  more: boolean;
}

/** Most texts one GET /api/sync?texts=ID,ID asks for. */
export const MAX_TEXT_IDS = 50;

/** GET /api/sync?texts=ID,ID: those documents' texts. */
export interface TextsResponse {
  texts: { id: string; text: string }[];
  /** Asked for but not sent: more than fits in one answer, so ask again. An id in neither list isn't in the account. */
  left: string[];
}

/** POST /api/sync {changes} */
export interface PushResponse {
  rev: number;
  /** Changes the server refused because it has a newer version, with that version. */
  rejected: SyncItem[];
}

export const ID_PATTERN = /^[\w.-]{1,100}$/;
