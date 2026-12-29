// @vitest-environment node
/**
 * Contracts of bringing the Electron app's data to the native app (docs/product/desktop-core.md#from-the-electron-app):
 * everything arrives, nothing here is replaced, twice makes no doubles, and an interruption changes nothing. One made-up
 * window is read by the app's own code and added to the native app's file.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadConversations, loadMemories, loadProjects, loadSettings } from "@/lib/chat/conversation-store";
import { getFullText, putFullText } from "@/lib/chat/file-store";
import { loadKnowledge, saveKnowledge } from "@/lib/knowledge/knowledge";
import { getText, getVectors, putText, putVectors } from "@/lib/knowledge/store";
import { loadTheme } from "@/lib/theme";
import { saveOutput } from "@/lib/tools/tool-output";
import { openStorage } from "@/lib/workspace/page/storage";

import type { Item, Missed } from "./items";
import { filesHere, HandoverError, mergeHandover } from "./merge";
import { takePreferences } from "./preferences";
import { planHandover, readHandover, STAYS } from "./read";

let dir: string;
let open: ReturnType<typeof openStorage> | null = null;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "handover-"))));
afterEach(() => {
  open?.close();
  open = null;
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

/** A window that keeps its things in this file, for as long as `work` runs. */
async function within<T>(name: string, work: () => T | Promise<T>): Promise<T> {
  open = openStorage(path.join(dir, name));
  const page = { localStorage: open.local, sessionStorage: new Map(), addEventListener: () => undefined, location: new URL("neuralgtr://app/app") };
  vi.stubGlobal("window", page);
  vi.stubGlobal("localStorage", open.local);
  vi.stubGlobal("indexedDB", open.indexedDB);
  vi.stubGlobal("document", { cookie: "" });
  try {
    return await work();
  } finally {
    open.close();
    open = null;
    vi.unstubAllGlobals();
  }
}

const set = (key: string, value: unknown) => window.localStorage.setItem(key, JSON.stringify(value));
const chat = (id: string, title = `Chat ${id}`, content = "Hello") => ({
  id,
  title,
  updatedAt: 1,
  messages: [
    { id: `${id}-1`, role: "user", content },
    { id: `${id}-2`, role: "assistant", content: "Hi", branches: { index: 1, tails: [[{ id: `${id}-0`, role: "assistant", content: "First" }], []] } },
  ],
});
const canvas = { title: "Plan", language: "markdown", content: "# Plan", versions: ["#"], open: false };
const vectors = new Float32Array([0.25, -1.5, 3]);

/** What an Electron window of a made-up user keeps. */
async function fill() {
  // The blank one is what the window keeps ready for the next question.
  set("neuralgtr.conversations.v1", [{ ...chat("blank", "New chat"), messages: [] }, { ...chat("a"), canvas, projectId: "p" }, chat("b")]);
  set("neuralgtr.projects.v1", [{ id: "p", name: "Kitchen", instructions: "Be brief", files: [], createdAt: 1 }]);
  set("neuralgtr.memory.v1", [{ id: "m", text: "Likes tea", createdAt: 1 }]);
  saveKnowledge([{ id: "k", name: "Manuals", createdAt: 1, sources: [{ id: "s", name: "oven.pdf", kind: "file", chars: 9, addedAt: 1 }] }]);
  set("neuralgtr.settings.v1", { temperature: 0.2, systemPrompt: "Theirs", presets: [{ id: "x", name: "Writer", model: "m1" }], defaults: 2 });
  set("neuralgtr.shortcuts", { search: "mod+p", "new-chat": "mod+n" });
  set("neuralgtr.providers.v1", [{ id: "1", key: "SECRET-KEY" }]);
  set("neuralgtr.search-backend.v1", { key: "SECRET-KEY" });
  window.localStorage.setItem("neuralgtr.serve.token", "SECRET-KEY");
  window.localStorage.setItem("neuralgtr.theme", "dark");
  await putFullText("att", "The whole document");
  await putFullText("film", "data:video/mp4;base64,AAAA");
  await saveOutput("run", "A long output");
  await putText("s", "Turn left");
  await putVectors("s", vectors);
}

async function all(missed: Missed[] = [], has?: Set<string>): Promise<Item[]> {
  const out: Item[] = [];
  // As it is on the way: text.
  for await (const item of readHandover((m) => missed.push(m), (_, id) => !!has?.has(id))) out.push(JSON.parse(JSON.stringify(item)) as Item);
  return out;
}
const native = () => path.join(dir, "chats.db");

describe("the handover", () => {
  it("brings everything over whole", async () => {
    const { items, plan } = await within("old", async () => (await fill(), { items: await all(), plan: await planHandover() }));
    expect(plan).toEqual({ chats: 2, projects: 1, memories: 1, knowledge: 1, files: 5, settings: 1 });
    const done = await mergeHandover(native(), items);
    expect(done).toEqual({ added: Object.entries({ chats: 2, projects: 1, memories: 1, knowledge: 1, files: 5, settings: 1 }).map(([kind, count]) => ({ kind, count })), already: [], missed: [] });
    // Another process reads it: the modules' own copies of the old window would hide a missing one.
    vi.resetModules();
    const files = await import("@/lib/chat/file-store");
    const outputs = await import("@/lib/tools/tool-output");
    await within("chats.db", async () => {
      expect(loadConversations()).toEqual([{ ...chat("a"), canvas, projectId: "p" }, chat("b")]);
      expect(loadProjects()[0].name).toBe("Kitchen");
      expect(loadMemories()[0].text).toBe("Likes tea");
      expect(loadKnowledge()[0].sources[0].id).toBe("s");
      expect(loadSettings()).toMatchObject({ temperature: 0.2, systemPrompt: "Theirs", presets: [{ id: "x" }] });
      expect(await files.getFullText("att")).toBe("The whole document");
      expect(await files.getFullText("film")).toBe("data:video/mp4;base64,AAAA");
      expect(await outputs.loadOutput("run")).toBe("A long output");
      expect(await getText("s")).toBe("Turn left");
      expect(await getVectors("s")).toEqual(vectors);
      takePreferences();
      expect(loadTheme()).toBe("dark");
      expect(window.localStorage.getItem("neuralgtr.handover.v1")).toBeNull();
    });
  });

  it("never reads a key", async () => {
    const items = await within("old", async () => (await fill(), all()));
    expect(JSON.stringify(items)).not.toContain("SECRET-KEY");
  });

  it("leaves the old window as it was, and makes no store it never had", async () => {
    await within("old", async () => {
      set("neuralgtr.conversations.v1", [chat("a")]);
      const before = JSON.stringify([...Array(window.localStorage.length).keys()].map((i) => window.localStorage.getItem(window.localStorage.key(i)!)));
      await all();
      expect(JSON.stringify([...Array(window.localStorage.length).keys()].map((i) => window.localStorage.getItem(window.localStorage.key(i)!)))).toBe(before);
    });
  });

  it("replaces nothing that is here", async () => {
    await within("chats.db", async () => {
      set("neuralgtr.conversations.v1", [chat("a", "Mine")]);
      set("neuralgtr.settings.v1", { temperature: 0.9, presets: [{ id: "y", name: "Mine", model: "m2" }], defaults: 2 });
      set("neuralgtr.shortcuts", { search: "mod+j" });
      window.localStorage.setItem("neuralgtr.theme", "light");
      await putText("s", "Mine");
    });
    const done = await mergeHandover(native(), await within("old", async () => (await fill(), all())));
    expect(done.already).toEqual([{ kind: "chats", count: 1 }, { kind: "files", count: 1 }]);
    await within("chats.db", async () => {
      expect(loadConversations().map((c) => c.title)).toEqual(["Mine", "Chat b"]);
      expect(loadSettings()).toMatchObject({ temperature: 0.9, systemPrompt: "Theirs", presets: [{ id: "y" }, { id: "x" }] });
      expect(JSON.parse(window.localStorage.getItem("neuralgtr.shortcuts")!)).toEqual({ search: "mod+j", "new-chat": "mod+n" });
      expect(await getText("s")).toBe("Mine");
      takePreferences();
      expect(loadTheme()).toBe("light");
    });
  });

  it("adds only what is new the second time, and what was deleted here stays deleted", async () => {
    await mergeHandover(native(), await within("old", async () => (await fill(), all())));
    await within("chats.db", () => set("neuralgtr.conversations.v1", loadConversations().filter((c) => c.id !== "b")));
    const items = await within("old", async () => {
      set("neuralgtr.conversations.v1", [...loadConversations(), chat("c")]);
      return all([], filesHere(native()));
    });
    expect(items.filter((i) => i.kind === "files")).toEqual([]);
    const done = await mergeHandover(native(), items);
    expect(done.added).toEqual([{ kind: "chats", count: 1 }]);
    expect((await mergeHandover(native(), items)).added).toEqual([]);
    await within("chats.db", () => expect(loadConversations().map((c) => c.id)).toEqual(["a", "c"]));
  });

  it("changes nothing when it is cut off or the disk is full", async () => {
    await within("chats.db", () => set("neuralgtr.conversations.v1", [chat("mine")]));
    const items = await within("old", async () => (await fill(), all()));
    for (const [why, error] of [
      ["other", new Error("cut")],
      ["full", Object.assign(new Error("database or disk is full"), { errcode: 13 })],
    ] as const) {
      const cut = (function* () {
        yield* items.slice(0, -1);
        throw error;
      })();
      const failed = await mergeHandover(native(), cut).then(() => null, (e: unknown) => e);
      expect(failed).toBeInstanceOf(HandoverError);
      expect((failed as HandoverError).why).toBe(why);
      await within("chats.db", () => expect([loadConversations().map((c) => c.id), window.localStorage.length]).toEqual([["mine"], 1]));
      expect(filesHere(native()).size).toBe(0);
    }
    expect((await mergeHandover(native(), items)).added.find((a) => a.kind === "chats")?.count).toBe(2);
  });

  it("names what can't move and goes on with the rest", async () => {
    const missed: Missed[] = [];
    const items = await within("old", async () => {
      set("neuralgtr.conversations.v1", [{ id: "x", title: "Broken one", messages: "?" }, chat("a")]);
      window.localStorage.setItem("neuralgtr.projects.v1", "{half");
      return all(missed);
    });
    expect(missed).toEqual([
      { kind: "projects", why: "unreadable" },
      { kind: "chats", name: "Broken one", why: "unreadable" },
    ]);
    expect(items.map((i) => i.id)).toEqual(["setup", "a"]);
  });

  it("leaves chats shared with others to the account, and says so", async () => {
    const shared = { ...chat("s", "Trip"), shared: { id: "x", role: "owner", members: 2, ownerName: "Sam", linkOn: false } };
    const left: Missed[] = [{ kind: "chats", name: "Trip", why: "shared" }];
    const missed: Missed[] = [];
    const { items, plan } = await within("old", async () => {
      set("neuralgtr.conversations.v1", [shared, chat("a")]);
      return { items: await all(missed), plan: await planHandover() };
    });
    expect(missed).toEqual(left);
    expect(plan.chats).toBe(1);
    expect(items.map((i) => i.id)).toEqual(["setup", "a"]);
    expect((await mergeHandover(native(), [{ kind: "chats", id: "s", value: shared }])).missed).toEqual(left);
  });

  it("takes only what has the right shape, whoever sent it", async () => {
    const bad = [
      { kind: "chats", id: "a", value: { ...chat("other") } },
      { kind: "chats", id: "p", value: { ...chat("p"), private: true } },
      { kind: "memories", id: "m", value: { id: "m" } },
      { kind: "files", id: "elsewhere/x", value: "text" },
      { kind: "files", id: "vectors/x", value: { floats: "AAA=", at: 1 } },
      { kind: "constructor", id: "x", value: {} },
    ] as Item[];
    const done = await mergeHandover(native(), bad);
    expect(done.added).toEqual([]);
    expect(done.missed).toHaveLength(bad.length);
  });

  it("stops at as many memories as the app keeps, and names the rest", async () => {
    const items = Array.from({ length: 203 }, (_, i): Item => ({ kind: "memories", id: `m${i}`, value: { id: `m${i}`, text: `Fact ${i}`, createdAt: i } }));
    const done = await mergeHandover(native(), items);
    expect(done.added).toEqual([{ kind: "memories", count: 200 }]);
    expect(done.missed.filter((m) => m.why === "full")).toHaveLength(3);
  });

  it("is quick and whole with thousands of chats and hundreds of pictures", async () => {
    const picture = `data:image/png;base64,${"iVBORw0KGgo".repeat(40_000)}`; // about 440 KB
    const [chats, pictures] = [4000, 300];
    const began = performance.now();
    const items = function* (): Generator<Item> {
      for (let i = 0; i < chats; i++) yield { kind: "chats", id: `c${i}`, value: chat(`c${i}`, `Chat ${i}`, "Some words. ".repeat(200)) };
      for (let i = 0; i < pictures; i++) yield { kind: "files", id: `files/pic${i}`, value: picture };
    };
    const done = await mergeHandover(native(), items());
    expect(done.added).toEqual([{ kind: "chats", count: chats }, { kind: "files", count: pictures }]);
    expect(performance.now() - began).toBeLessThan(15_000);
    await within("chats.db", async () => {
      expect(loadConversations()).toHaveLength(chats);
      expect(await getFullText("pic299")).toBe(picture);
    });
  }, 30_000);
});

describe("what stays", () => {
  /** Every key and database the web app names. */
  it("is decided for every key the window keeps", () => {
    const src = path.join(import.meta.dirname, "../..");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\.d\.|handover/.test(f));
    const keys = new Set<string>();
    for (const f of files) {
      const text = readFileSync(path.join(src, f), "utf8");
      if (!/localStorage|sessionStorage|indexedDB/.test(text)) continue;
      for (const m of text.matchAll(/(?:_KEY|\bKEY|\bDB|\bKEEP|\bIMPORTED|LOCAL_KEYS[^;]*?)[^;"'`\n]*?["'](neuralgtr[.-][\w.-]+)["']/g)) keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(25);
    const moved = ["conversations.v1", "projects.v1", "memory.v1", "knowledge.v1", "settings.v1", "shortcuts", "theme", "customTheme", "location-ask", "code.settings", "code.skills.off"].map((k) => `neuralgtr.${k}`);
    const stores = ["neuralgtr-files", "neuralgtr-knowledge", "neuralgtr-outputs"];
    expect([...keys].filter((k) => ![...moved, ...stores].includes(k) && !(k in STAYS))).toEqual([]);
  });
});
