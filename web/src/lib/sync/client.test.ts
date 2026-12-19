import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import type { Conversation } from "@/types/chat";

import { clearSyncedLocalData, detectChanges, emptyState, markPushed, mergeRemote, pushBatches, saveSyncState, type LocalData } from "./client";

const conv = (id: string, text = "hi", extra: Partial<Conversation> = {}): Conversation => ({
  id,
  title: text,
  messages: [{ id: `${id}-m`, role: "user", content: text }],
  updatedAt: 1,
  ...extra,
});
const data = (conversations: Conversation[], memories: LocalData["memories"] = []): LocalData => ({
  conversations,
  projects: [],
  memories,
  settings: DEFAULT_SETTINGS,
  codeSessions: [],
});
const keys = (o: object) => Object.keys(o).sort();

describe("account sync client", () => {
  it("syncs the preferences as one item, and takes a newer copy", () => {
    const prefs = { theme: "dark" as const, code: {} as never, skillsOff: [] };
    const withPrefs = { ...data([]), preferences: prefs };
    const s = detectChanges(emptyState("u1"), withPrefs, 5);
    expect(keys(s.pending)).toEqual(["preferences:preferences", "settings:settings"]);
    const theirs = { ...prefs, theme: "light" as const };
    const r = mergeRemote(withPrefs, s, [{ kind: "preferences", id: "preferences", stamp: 10, data: theirs }]);
    expect(r.changed).toBe(true);
    expect(r.data.preferences).toEqual(theirs);
  });

  it("queues new and changed items, never private, shared or empty chats", () => {
    const d = data([conv("a"), conv("p", "x", { private: true }), conv("s", "x", { shared: { id: "s1", role: "owner" } as never }), { ...conv("e"), messages: [] }]);
    const s = detectChanges(emptyState("u1"), d, 5);
    expect(keys(s.pending)).toEqual(["conversation:a", "settings:settings"]);
    expect(s.pending["conversation:a"].stamp).toBe(5);
  });

  it("sends a change once, then nothing until it changes again", () => {
    let s = detectChanges(emptyState("u1"), data([conv("a")]), 5);
    const { batches } = pushBatches(s, data([conv("a")]));
    s = markPushed(s, batches.flat());
    expect(s.pending).toEqual({});
    expect(detectChanges(s, data([conv("a")]), 6).pending).toEqual({});
    expect(keys(detectChanges(s, data([conv("a", "edited")]), 7).pending)).toEqual(["conversation:a"]);
  });

  it("turns a deleted item into a deletion", () => {
    let s = detectChanges(emptyState("u1"), data([conv("a")]), 5);
    s = markPushed(s, pushBatches(s, data([conv("a")])).batches.flat());
    s = detectChanges(s, data([]), 9);
    expect(s.pending["conversation:a"]).toEqual({ h: "", stamp: 9 });
    expect(pushBatches(s, data([])).batches.flat()).toEqual([{ kind: "conversation", id: "a", stamp: 9, deleted: true }]);
  });

  it("applies remote changes unless a local edit is newer", () => {
    let s = detectChanges(emptyState("u1"), data([conv("a", "mine")]), 50);
    // An older server version loses to the pending local edit.
    let r = mergeRemote(data([conv("a", "mine")]), s, [{ kind: "conversation", id: "a", stamp: 10, data: conv("a", "theirs") }]);
    expect(r.changed).toBe(false);
    expect(r.data.conversations[0].title).toBe("mine");
    // A newer one wins and is recorded as on the server.
    r = mergeRemote(data([conv("a", "mine")]), s, [{ kind: "conversation", id: "a", stamp: 60, data: conv("a", "theirs") }]);
    expect(r.data.conversations[0].title).toBe("theirs");
    s = detectChanges(r.state, r.data, 70);
    expect(s.pending["conversation:a"]).toBeUndefined();
    // New items are added; deletions remove.
    r = mergeRemote(r.data, s, [
      { kind: "memory", id: "m1", stamp: 1, data: { id: "m1", text: "likes tea", createdAt: 1 } },
      { kind: "conversation", id: "a", stamp: 80, deleted: true },
    ]);
    expect(r.data.memories.map((m) => m.id)).toEqual(["m1"]);
    expect(r.data.conversations).toEqual([]);
  });

  it("keeps a memory's use counters on the device, so using it never undoes a forget made elsewhere", () => {
    const tea = { id: "m1", text: "The user likes tea.", createdAt: 1 };
    let s = detectChanges(emptyState("u1"), data([], [tea]), 5);
    s = markPushed(s, pushBatches(s, data([], [tea])).batches.flat());
    // A reply here uses the memory (markUsed): nothing to send.
    const used = { ...tea, uses: 3, lastUsedAt: 100 };
    s = detectChanges(s, data([], [used]), 100);
    expect(s.pending).toEqual({});
    // Another device forgot it earlier: the forget applies here instead of being overwritten.
    let r = mergeRemote(data([], [used]), s, [{ kind: "memory", id: "m1", stamp: 50, deleted: true }]);
    expect(r.data.memories).toEqual([]);
    // Another device edited it: the edit comes in, and this device's counters stay.
    r = mergeRemote(data([], [used]), s, [{ kind: "memory", id: "m1", stamp: 60, data: { ...tea, text: "The user likes green tea.", uses: 9 } }]);
    expect(r.data.memories).toEqual([{ ...tea, text: "The user likes green tea.", uses: 3, lastUsedAt: 100 }]);
  });

  it("splits big pushes and skips items over the size limit", () => {
    const d = data([conv("a", "x".repeat(300)), conv("b", "y".repeat(300)), conv("c", "z".repeat(3000))]);
    const s = detectChanges(emptyState("u1"), d, 1);
    const { batches, tooBig } = pushBatches(s, d, 800, 2000);
    expect(keys(tooBig)).toEqual(["conversation:c"]);
    // a, b and the settings: each chat is ~650 bytes, so no two chats share an 800-byte batch.
    expect(batches.flat().length).toBe(3);
    expect(batches.every((b) => b.filter((c) => c.kind === "conversation").length <= 1)).toBe(true);
    // A skipped item isn't queued again until it changes.
    expect(detectChanges({ ...s, pending: {}, tooBig }, d, 2).pending["conversation:c"]).toBeUndefined();
  });

  it("keeps Code sessions from the account, and never reads one as the settings", () => {
    const session = { id: "s1", computer: { id: "mac-1234", name: "Studio", platform: "darwin" }, project: "site", title: "Fix the build", createdAt: 1, updatedAt: 2, entries: [], earlier: 0 };
    const s = detectChanges(emptyState("u1"), data([]), 1);
    let r = mergeRemote(data([]), s, [{ kind: "code-session", id: "s1", stamp: 5, data: session }]);
    expect(r.data.codeSessions).toEqual([session]);
    expect(r.data.settings).toBe(DEFAULT_SETTINGS);
    // Kept as pulled: nothing to send back.
    expect(detectChanges(r.state, r.data, 6).pending["code-session:s1"]).toBeUndefined();
    r = mergeRemote(r.data, r.state, [{ kind: "code-session", id: "s1", stamp: 9, deleted: true }]);
    expect(r.data.codeSessions).toEqual([]);
  });

  it("keeps the location on each device", () => {
    const here = { ...data([]), settings: { ...DEFAULT_SETTINGS, location: "Berlin" } };
    const s = detectChanges(emptyState("u1"), here, 1);
    const sent = pushBatches(s, here).batches.flat().find((c) => c.kind === "settings")!;
    expect(sent.data).not.toHaveProperty("location");
    const r = mergeRemote(here, s, [{ kind: "settings", id: "settings", stamp: 9, data: { ...DEFAULT_SETTINGS, location: "Paris", temperature: 0.2 } }]);
    expect(r.data.settings.location).toBe("Berlin");
    expect(r.data.settings.temperature).toBe(0.2);
  });
});

describe("signing out", () => {
  afterEach(() => vi.unstubAllGlobals());
  const storage = (entries: Record<string, string>) => {
    const store = new Map(Object.entries(entries));
    const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    vi.stubGlobal("window", { localStorage });
    return store;
  };
  const local = { "neuralgtr.conversations.v1": "[]", "neuralgtr.memory.v1": "[]", "neuralgtr.projects.v1": "[]", "neuralgtr.settings.v1": "{}", "neuralgtr.code-sessions.v1": "[]", "neuralgtr.theme": "dark" };

  it("removes everything that came from the account, and keeps what is only this device's", () => {
    const store = storage(local);
    saveSyncState(emptyState("u1"));
    expect(clearSyncedLocalData()).toBe(true);
    expect([...store.keys()]).toEqual(["neuralgtr.theme"]);
  });

  it("leaves a guest's data alone", () => {
    const store = storage(local);
    expect(clearSyncedLocalData()).toBe(false);
    expect(store.size).toBe(6);
  });
});
