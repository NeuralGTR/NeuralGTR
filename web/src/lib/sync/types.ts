/** Account sync (docs/product/sync.md): what the browser and /api/sync exchange. */

export const SYNC_KINDS = ["conversation", "project", "memory", "settings"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** One synced thing: a chat, a project, a memory, or the settings (id "settings"). */
export interface SyncItem {
  kind: SyncKind;
  id: string;
  /** When the browser saw this version change (ms). The newest stamp wins. */
  stamp: number;
  deleted?: boolean;
  /** The item as the app stores it; absent when deleted. */
  data?: unknown;
}

/** GET /api/sync?since=REV */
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
