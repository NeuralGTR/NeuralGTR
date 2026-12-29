/**
 * Account sync in the browser (docs/product/sync.md): pure functions the sync hook runs.
 *
 * The browser keeps a record of what the server has (`SyncState.items`: a hash and stamp per item).
 * Each cycle:
 *  1. `detectChanges`: every item whose JSON hash differs from the record, or that disappeared, is
 *     queued in `pending` with the time it was noticed (its stamp; the newest stamp wins).
 *  2. Pull: the server's changes since `rev`; `mergeRemote` applies them unless a pending local
 *     edit is newer.
 *  3. Push the pending changes; refused ones (the server had newer) are applied like pulled ones.
 * Private chats, shared chats (synced by sharing, docs/product/sharing.md) and empty chats never sync. Code sessions
 * (lib/sync/code-sessions.ts) are written by the computer they run on; other devices only keep them.
 */

import { currentDefaults } from "@/lib/chat/conversation-store";
import { CODE_SESSIONS_KEY, type SyncedCodeSession } from "@/lib/sync/code-sessions";
import type { Preferences } from "@/lib/sync/preferences";
import { ID_PATTERN, type SyncItem, type SyncKind } from "@/lib/sync/types";
import { loadKnowledge, saveKnowledge } from "@/lib/knowledge/knowledge";
import type { ChatSettings, Conversation, KnowledgeBase, Memory, Project } from "@/types/chat";

export interface LocalData {
  conversations: Conversation[];
  projects: Project[];
  memories: Memory[];
  settings: ChatSettings;
  codeSessions: SyncedCodeSession[];
  /** The theme and Code's settings (lib/sync/preferences.ts); absent where nothing reads them. */
  preferences?: Preferences;
  /** Every knowledge base; only those with `sync` on are synced. */
  knowledge?: KnowledgeBase[];
}

interface Entry {
  /** Hash of the item's JSON; "" for a deletion. */
  h: string;
  stamp: number;
}

export interface SyncState {
  /** The account this browser's data is synced with (null: never synced). */
  userId: string | null;
  rev: number;
  /** What the server has, as far as this browser knows. */
  items: Record<string, Entry>;
  /** Local changes not on the server yet. */
  pending: Record<string, Entry>;
  /** Items too big to sync (skipped until they change). */
  tooBig: Record<string, string>;
  lastSyncedAt: number | null;
  /** Which kinds this browser had learned to ask for when it last pulled (`ASKS`). */
  asks?: number;
  /** Sync was turned off here (Settings → Your data) after this: changes since then are in no account. */
  paused?: boolean;
}

/**
 * Goes up with each new kind in `OPT_IN`: a browser that last synced before it has moved past such items without seeing
 * them, so it reads everything again once.
 */
const ASKS = 1;

export const emptyState = (userId: string | null = null): SyncState => ({ userId, rev: 0, items: {}, pending: {}, tooBig: {}, lastSyncedAt: null, asks: ASKS });

export const itemKey = (kind: SyncKind, id: string) => `${kind}:${id}`;
const splitKey = (k: string) => {
  const i = k.indexOf(":");
  return { kind: k.slice(0, i) as SyncKind, id: k.slice(i + 1) };
};

/** 53-bit string hash (cyrb53): change detection only, not security. */
export function hashText(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** A chat that syncs: saved (not private), yours alone (not shared), and not empty. */
export const syncable = (c: Conversation) => !c.private && !c.shared && c.messages.length > 0 && ID_PATTERN.test(c.id);

/** Settings that follow the account. The location stays on each device (it is where that device is). */
export function syncedSettings(settings: ChatSettings): Partial<ChatSettings> {
  const { location: _location, ...rest } = settings;
  void _location;
  return rest;
}

/**
 * A memory as it syncs: without how often and when this device last gave it to a model (`markUsed` after every
 * reply). Those are this device's own counters: syncing them would re-send every memory a reply used, and such a
 * write, stamped later, would undo an edit or a forget made meanwhile on another device.
 */
export function syncedMemory(m: Memory): Memory {
  const { uses: _uses, lastUsedAt: _lastUsedAt, ...rest } = m;
  void _uses;
  void _lastUsedAt;
  return rest;
}

/** Whether memories are kept in the account (the default) or only on each device (`memorySync`). */
export const memoriesInAccount = (settings: Partial<ChatSettings>) => settings.memorySync !== "device";

/** Every item that should be on the server, by key, with its JSON. */
export function localItems(data: LocalData): Map<string, { kind: SyncKind; id: string; value: unknown; json: string }> {
  const out = new Map<string, { kind: SyncKind; id: string; value: unknown; json: string }>();
  const add = (kind: SyncKind, id: string, value: unknown) => out.set(itemKey(kind, id), { kind, id, value, json: JSON.stringify(value) });
  for (const c of data.conversations) if (syncable(c)) add("conversation", c.id, c);
  for (const p of data.projects) if (ID_PATTERN.test(p.id)) add("project", p.id, p);
  // Kept on each device: none go up, and the account's copies are deleted (detectChanges), never this device's.
  if (memoriesInAccount(data.settings)) for (const m of data.memories) if (ID_PATTERN.test(m.id)) add("memory", m.id, syncedMemory(m));
  add("settings", "settings", syncedSettings(data.settings));
  for (const c of data.codeSessions) if (ID_PATTERN.test(c.id)) add("code-session", c.id, c);
  if (data.preferences) add("preferences", "preferences", data.preferences);
  for (const b of data.knowledge ?? []) if (b.sync && ID_PATTERN.test(b.id)) add("knowledge", b.id, b);
  return out;
}

/** Queues every local change since the last sync, stamped `now`. Returns a new state. */
export function detectChanges(state: SyncState, data: LocalData, now = Date.now()): SyncState {
  const local = localItems(data);
  const pending = { ...state.pending };
  for (const [k, item] of local) {
    const h = hashText(item.json);
    if (state.tooBig[k] === h) continue;
    const known = pending[k] ?? state.items[k];
    if (known?.h !== h) pending[k] = { h, stamp: now };
  }
  for (const k of Object.keys(state.items)) {
    if (local.has(k) || state.items[k].h === "") continue;
    if (pending[k]?.h !== "") pending[k] = { h: "", stamp: now };
  }
  // A queued change that was undone (the item is back to what the server has) has nothing to send.
  for (const k of Object.keys(pending)) if (pending[k].h === (state.items[k]?.h ?? (local.has(k) ? null : ""))) delete pending[k];
  return { ...state, pending };
}

/** The pending changes as items to push, in batches of at most `maxBytes` of JSON. */
export function pushBatches(state: SyncState, data: LocalData, maxBytes = 4 * 1024 * 1024, itemMax = 10 * 1024 * 1024) {
  const local = localItems(data);
  const batches: SyncItem[][] = [];
  const tooBig: Record<string, string> = {};
  let batch: SyncItem[] = [];
  let size = 0;
  for (const [k, p] of Object.entries(state.pending)) {
    const { kind, id } = splitKey(k);
    const item = local.get(k);
    // Changed again since it was queued: send what is there now (the next detection re-stamps it).
    if (p.h !== "" && (!item || hashText(item.json) !== p.h)) continue;
    const change: SyncItem = p.h === "" ? { kind, id, stamp: p.stamp, deleted: true } : { kind, id, stamp: p.stamp, data: item!.value };
    const bytes = item?.json.length ?? 50;
    if (bytes > itemMax) {
      tooBig[k] = p.h;
      continue;
    }
    if (batch.length && (size + bytes > maxBytes || batch.length >= 400)) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(change);
    size += bytes;
  }
  if (batch.length) batches.push(batch);
  return { batches, tooBig };
}

/** Records that these changes reached the server. */
export function markPushed(state: SyncState, pushed: SyncItem[]): SyncState {
  const items = { ...state.items };
  const pending = { ...state.pending };
  for (const c of pushed) {
    const k = itemKey(c.kind, c.id);
    const p = pending[k];
    if (!p || p.stamp !== c.stamp) continue;
    items[k] = p;
    delete pending[k];
  }
  return { ...state, items, pending };
}

/**
 * Applies the server's items to the local data. An item is skipped when a pending local edit is
 * newer (it will be pushed and win). Returns the new data and state, and whether anything changed.
 */
export function mergeRemote(data: LocalData, state: SyncState, remote: SyncItem[]): { data: LocalData; state: SyncState; changed: boolean } {
  const items = { ...state.items };
  const pending = { ...state.pending };
  let { conversations, projects, memories, settings, codeSessions, preferences, knowledge } = data;
  let changed = false;
  // Memories kept on each device ignore the account's memory items: the deletes another device sends when it turns that
  // on must not empty this one. The choice is a setting, so one in this batch counts (it is pushed before those deletes).
  const lastSettings = remote.findLast((r) => r.kind === "settings" && !r.deleted && (pending[itemKey(r.kind, r.id)]?.stamp ?? 0) <= r.stamp);
  const memoriesHere = !memoriesInAccount((lastSettings?.data as Partial<ChatSettings> | undefined) ?? settings);
  for (const r of remote) {
    const k = itemKey(r.kind, r.id);
    const mine = pending[k];
    if (mine && mine.stamp > r.stamp) continue;
    const h = r.deleted ? "" : hashText(JSON.stringify(r.data));
    items[k] = { h, stamp: r.stamp };
    delete pending[k];
    const upsert = <T extends { id: string }>(list: T[], value: T): T[] => {
      const i = list.findIndex((x) => x.id === value.id);
      if (i < 0) return [value, ...list];
      if (JSON.stringify(list[i]) === JSON.stringify(value)) return list;
      const next = [...list];
      next[i] = value;
      return next;
    };
    const drop = <T extends { id: string }>(list: T[]) => (list.some((x) => x.id === r.id) ? list.filter((x) => x.id !== r.id) : list);
    const before = { conversations, projects, memories, settings, codeSessions, preferences, knowledge };
    if (r.kind === "conversation") conversations = r.deleted ? drop(conversations) : upsert(conversations, r.data as Conversation);
    else if (r.kind === "project") projects = r.deleted ? drop(projects) : upsert(projects, r.data as Project);
    else if (r.kind === "memory" && memoriesHere) {
      // Only recorded (above): if memories go back to the account, this device then sends whichever of its own differ.
    } else if (r.kind === "memory") {
      // This device's use counters stay (syncedMemory); an item from before they were left out brings none of its own.
      if (r.deleted) memories = drop(memories);
      else {
        const local = memories.find((m) => m.id === r.id);
        const value = syncedMemory(r.data as Memory);
        memories = upsert(memories, local?.uses || local?.lastUsedAt ? { ...value, uses: local.uses, lastUsedAt: local.lastUsedAt } : value);
      }
    }
    else if (r.kind === "code-session") codeSessions = r.deleted ? drop(codeSessions) : upsert(codeSessions, r.data as SyncedCodeSession);
    else if (r.kind === "knowledge") {
      // Turning a base's sync off deletes the account's copy, not the one kept on this device.
      if (knowledge && r.deleted) knowledge = knowledge.some((b) => b.id === r.id && b.sync) ? knowledge.filter((b) => b.id !== r.id) : knowledge;
      else if (knowledge) knowledge = upsert(knowledge, r.data as KnowledgeBase);
    } else if (r.kind === "settings" && !r.deleted && JSON.stringify(syncedSettings(settings)) !== JSON.stringify(r.data)) {
      const { location: _ignored, ...remoteSettings } = r.data as Partial<ChatSettings>;
      void _ignored;
      // A copy from an app that didn't have today's defaults yet doesn't bring the old ones back.
      settings = { ...settings, ...currentDefaults(remoteSettings) };
    } else if (r.kind === "preferences" && !r.deleted && preferences && JSON.stringify(preferences) !== JSON.stringify(r.data)) preferences = r.data as Preferences;
    if (
      before.conversations !== conversations ||
      before.projects !== projects ||
      before.memories !== memories ||
      before.settings !== settings ||
      before.codeSessions !== codeSessions ||
      before.preferences !== preferences ||
      before.knowledge !== knowledge
    )
      changed = true;
  }
  return { data: { conversations, projects, memories, settings, codeSessions, ...(preferences ? { preferences } : {}), ...(knowledge ? { knowledge } : {}) }, state: { ...state, items, pending }, changed };
}

// ---------------------------------------------------------------------------------------------
// Persistence and sign-out

const STATE_KEY = "neuralgtr.sync.v1";
/** Which knowledge texts are in the account (lib/knowledge/sync.ts). */
export const TEXTS_KEY = "neuralgtr.knowledge-sync.v1";
/** The local copies of account data: cleared on sign-out so the next person here doesn't see them. */
const LOCAL_DATA_KEYS = ["neuralgtr.conversations.v1", "neuralgtr.memory.v1", "neuralgtr.projects.v1", "neuralgtr.settings.v1", CODE_SESSIONS_KEY];

export function loadSyncState(): SyncState {
  try {
    const raw = window.localStorage.getItem(STATE_KEY);
    if (!raw) return emptyState();
    const saved = JSON.parse(raw) as Partial<SyncState>;
    return { ...emptyState(), ...saved, ...(saved.asks === ASKS ? {} : { rev: 0, asks: ASKS }) };
  } catch {
    return emptyState();
  }
}

export function saveSyncState(state: SyncState): void {
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the next visit starts sync over (pull everything, push everything).
  }
}

/** Marks this browser's sync as turned off, so signing out later keeps what the account never got. */
export function pauseSync(): void {
  const state = loadSyncState();
  if (state.userId && !state.paused) saveSyncState({ ...state, paused: true });
}

/** The saved chats, projects and memories whose latest version isn't in the account, by storage key. */
function unsyncedLists(state: SyncState): [string, unknown[]][] {
  const lists: [string, SyncKind, (v: never) => unknown][] = [
    ["neuralgtr.conversations.v1", "conversation", (c) => c],
    ["neuralgtr.projects.v1", "project", (p) => p],
    ["neuralgtr.memory.v1", "memory", syncedMemory],
  ];
  return lists.flatMap(([key, kind, synced]): [string, unknown[]][] => {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return [];
    const kept = (saved as { id: string }[]).filter((v) => state.items[itemKey(kind, v.id)]?.h !== hashText(JSON.stringify(synced(v as never))));
    return kept.length ? [[key, kept]] : [];
  });
}

/**
 * On sign-out: when this browser's data is synced with an account, remove the local copies (they
 * are safe in the account) so whoever uses this browser next doesn't see them. Guest data that
 * never synced stays, and so do chats, projects and memories changed while sync was turned off here (`paused`): the
 * account doesn't have them. True when something was removed; kept files of those chats go with the
 * next load's prune (lib/chat/file-store.ts).
 */
export function clearSyncedLocalData(): boolean {
  try {
    const state = loadSyncState();
    if (!state.userId) return false;
    const unsynced = state.paused ? unsyncedLists(state) : [];
    for (const k of [...LOCAL_DATA_KEYS, STATE_KEY, TEXTS_KEY]) window.localStorage.removeItem(k);
    for (const [k, list] of unsynced) window.localStorage.setItem(k, JSON.stringify(list));
    // Knowledge bases kept only on this device are nowhere else: they stay, and Settings says so.
    saveKnowledge(loadKnowledge().filter((b) => !b.sync));
    return true;
  } catch {
    // Nothing stored or storage blocked.
    return false;
  }
}
