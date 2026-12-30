// @vitest-environment node
/**
 * The agent's clicks and typing in the built-in browser (browser.ts), on a page that treats input as Chromium does: it
 * throws it away until the page has drawn, and a page nobody sees draws only when a picture of it is asked for.
 */

import { EventEmitter } from "node:events";
import { mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, runInContext } from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the next page is like. */
const page = vi.hoisted(() => ({ paints: true, takesAfter: 1, covered: false, goes: "" }));

class Page extends EventEmitter {
  pictures = 0;
  got: string[] = [];
  #url = "";
  #heard: (() => void)[] = [];
  #world = createContext({});
  navigationHistory = { getEntryAtIndex: () => undefined, canGoBack: () => false, canGoForward: () => false };
  debugger = { attach: () => { throw new Error("none here"); }, isAttached: () => false };

  #open(url: string) {
    [this.#url, this.#heard, this.pictures] = [url, [], 0];
    const button = {
      tagName: "BUTTON", innerText: "Greet", isContentEditable: false, focus: () => undefined, scrollIntoView: () => undefined, getAttribute: () => null, setAttribute: () => undefined,
      getBoundingClientRect: () => ({ left: 20, top: 20, width: 100, height: 40 }),
    };
    this.#world = createContext({
      location: { href: url },
      document: { title: "Page", body: { innerText: this.got.join(" ") }, activeElement: { tagName: "INPUT" }, querySelector: () => button, querySelectorAll: (s: string) => (s.startsWith("a, button") ? [button] : []) },
      performance: { getEntriesByType: () => (page.paints && this.#draws() ? [{ name: "first-paint" }] : []) },
      addEventListener: (_type: string, f: () => void) => this.#heard.push(f),
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
    });
  }
  #draws = () => this.pictures >= page.takesAfter;
  async loadURL(url: string) {
    this.#open(url);
  }
  async executeJavaScriptInIsolatedWorld(_world: number, [{ code }]: { code: string }[]) {
    return runInContext(code, this.#world) as unknown;
  }
  async capturePage() {
    this.pictures += 1;
    // As Chromium answers for a page that hasn't drawn yet: the picture fails, but the page draws.
    throw new Error("UnknownVizError");
  }
  sendInputEvent(e: { type: string; keyCode?: string }) {
    if (!this.#draws() || page.covered) return;
    if (e.type === "keyDown") this.got.push(`key ${e.keyCode}`);
    if (e.type !== "mouseDown") return;
    this.got.push("click");
    for (const f of this.#heard.splice(0)) f();
    if (page.goes) this.#open(page.goes);
  }
  insertText = async (words: string) => void this.got.push(`text ${words}`);
  selectAll = () => undefined;
  getURL = () => this.#url;
  getTitle = () => "Page";
  getZoomFactor = () => 1;
  isLoading = () => false;
  isDestroyed = () => false;
  isAudioMuted = () => false;
  isCurrentlyAudible = () => false;
  setWindowOpenHandler = () => undefined;
  close = () => undefined;
}

let shown: Page;
vi.mock("../app-host/system", async () => ({
  ...(await import("../app-host/system")),
  WebContentsView: class {
    webContents = (shown = new Page());
    setBounds = () => undefined;
  },
}));

const { browserTool, closeBrowser } = await import("./browser");
const { configure } = await import("../app-host/system");
const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-browser-")));
configure({ data: base, logs: base, downloads: base, resources: base, version: "1.0.0", languages: ["en-US"], electronData: null, countFeed: null });
const p = { id: "p1", name: "Site", root: base } as Parameters<typeof browserTool>[0];
/** The tool's answer, with its waits passing at once. */
async function tool(name: string, a: Record<string, unknown>) {
  let over = false;
  const answer = Promise.resolve(browserTool(p, name, a)).finally(() => (over = true));
  answer.catch(() => undefined);
  while (!over) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(25);
  }
  return (await answer).output;
}

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));

afterEach(() => {
  closeBrowser("p1");
  vi.useRealTimers();
  Object.assign(page, { paints: true, takesAfter: 1, covered: false, goes: "" });
});

describe("a page nobody is looking at", () => {
  it.each([
    ["draws at once", { takesAfter: 1 }],
    ["draws late", { takesAfter: 5 }],
    ["has nothing to draw, so it never says it did", { paints: false, takesAfter: 20 }],
  ])("gets the click when it %s", async (_how, is) => {
    Object.assign(page, is);
    await tool("browser_open", { url: "3000" });
    expect(await tool("browser_click", { text: "Greet" })).toMatch(/^Clicked\. The page now:/);
    expect(shown.got).toEqual(["click"]);
  });

  it("gets what is typed, and Enter", async () => {
    await tool("browser_open", { url: "3000" });
    expect(await tool("browser_type", { selector: "input", value: "Ada", submit: true })).toMatch(/^Typed\./);
    expect(shown.got).toEqual(["click", "text Ada", "key Enter"]);
  });

  it("is asked to draw once, and again after it went elsewhere", async () => {
    page.goes = "http://localhost:3000/next";
    await tool("browser_open", { url: "3000" });
    expect(await tool("browser_click", { text: "Greet" })).toMatch(/^Clicked\. The page now:\n\nPage\nhttp:\/\/localhost:3000\/next/);
    page.goes = "";
    await tool("browser_click", { text: "Greet" });
    await tool("browser_click", { text: "Greet" });
    expect(shown.got).toEqual(["click", "click", "click"]);
    expect(shown.pictures).toBe(1);
  });
});

it("a click the page gave no sign of isn't called one", async () => {
  page.covered = true;
  await tool("browser_open", { url: "3000" });
  expect(await tool("browser_click", { text: "Greet" })).toMatch(/^The page gave no sign of getting the click/);
  expect(shown.got).toEqual([]);
});
