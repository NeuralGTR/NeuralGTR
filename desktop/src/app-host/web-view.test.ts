// @vitest-environment node
/**
 * The built-in browser (src/code/browser.ts) on a system's web view, played here: it keeps pages, says what happens to them
 * as the app does, and runs the scripts it is given on a page of this test's.
 */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserState } from "@/lib/browser/state";

import type { ViewOp } from "../code/browser-rules";
import type { WebOrder } from "./web-view";

vi.mock("electron", () => import("./electron"));

const { browserTool, browserView, closeBrowser, limitBrowser, setBrowserEmitter } = await import("../code/browser");
const { BrowserWindow, configure } = await import("./electron");
const { askThrough } = await import("./native");
const { fromPartition, webSaid, setWebOrders, WebContents } = await import("./web-view");
const { companyProxy } = await import("./web-view");

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-web-view-")));
const root = path.join(base, "site");
const p = { id: "p1", name: "Site", root } as Parameters<typeof browserView>[0];
const win = BrowserWindow.fromWebContents() as unknown as Parameters<typeof browserView>[1];

type Order = { id: string } & WebOrder;
let orders: Order[] = [];
/** The page each view really shows. */
let at: Record<string, string> = {};
/** What a page says of itself, by address. */
let words: Record<string, string> = {};
/** Addresses that answer otherwise than by being there. */
let instead: Record<string, (id: string) => void> = {};
let states: BrowserState[] = [];
let asked: { message: string }[] = [];
let answer = 2;

const say = (id: string, is: string, more: object = {}) => webSaid({ id, is, ...more });
const arrive = (id: string, url: string) => {
  at[id] = url;
  say(id, "at", { url, loading: false });
  say(id, "title", { title: words[url] ?? "Untitled" });
  say(id, "loaded", { url });
};
const system = (o: Order) => {
  orders.push(o);
  setTimeout(() => void play(o), 0);
};
async function play(o: Order) {
  if (o.do === "open" || o.do === "go") {
    say(o.id, "at", { url: o.url, loading: true });
    const other = instead[o.url];
    if (other) other(o.id);
    else arrive(o.id, o.url);
  } else if (o.do === "run") {
    const url = new URL(at[o.id]);
    const document = { title: words[at[o.id]] ?? "Untitled", body: { innerText: `Words of ${at[o.id]}` }, querySelectorAll: () => [], createElement: () => ({}), getElementById: () => null, documentElement: { append: () => undefined } };
    const run = Object.getPrototypeOf(async () => undefined).constructor("location", "document", o.script) as (l: URL, d: object) => Promise<string>;
    say(o.id, "answer", { n: o.n, text: await run(url, document) });
  } else if (o.do === "picture") say(o.id, "answer", { n: o.n, jpeg: Buffer.from("picture").toString("base64"), width: 800, height: 600 });
}
const view = (op: ViewOp) => browserView(p, win, op) as Promise<BrowserState>;
const open = (url: string, newTab = false) => view({ op: "open", url, newTab });
const tool = async (name: string, a: Record<string, unknown> = {}) => browserTool(p, name, a);

beforeAll(() => {
  mkdirSync(path.join(root, "sub"), { recursive: true });
  writeFileSync(path.join(root, "sub", "página.html"), "");
  configure({ data: path.join(base, "data"), logs: base, downloads: base, resources: base, version: "1.0.0", languages: ["en-US"], electronData: null, countFeed: null });
  setBrowserEmitter((s) => states.push(s));
  setWebOrders(system);
  // The user's answer in the app's dialog.
  askThrough(() => undefined);
});
vi.mock("./native", async (real) => ({
  ...(await real<typeof import("./native")>()),
  ask: async (what: string, arg: { message: string }) => {
    if (what !== "dialog.message") throw new Error("no");
    asked.push(arg);
    return { button: answer, checked: false };
  },
}));
beforeEach(() => {
  limitBrowser({ websites: true, devtools: false });
  [orders, at, words, instead, states, asked, answer] = [[], {}, {}, {}, [], [], 2];
});
afterEach(() => closeBrowser("p1"));

describe("the user's own servers and files", () => {
  it("open without a way out, and say where they are", async () => {
    words["http://localhost:3000/"] = "My app";
    const s = await open("3000");
    expect(orders[0]).toMatchObject({ do: "open", kind: "local", url: "http://localhost:3000/", way: null });
    expect(s).toMatchObject({ open: true, kind: "local", url: "http://localhost:3000/", title: "My app", loading: false });
    expect((await tool("browser_read")).output).toContain("Words of http://localhost:3000/");
    expect(asked).toEqual([]);
  });

  it("are a project's file as the app serves it, and its own address everywhere else", async () => {
    const s = await open("sub/página.html");
    expect(orders[0]).toMatchObject({ do: "open", kind: "local", url: "app://page/sub/p%C3%A1gina.html", root });
    expect(s.url).toBe(`file://${root}/sub/p%C3%A1gina.html`);
    await expect(open("../outside.html")).rejects.toThrow();
  });

  it("keep an address that is no file of the project as it is", async () => {
    await open("sub/página.html");
    const { id } = orders[0];
    for (const url of ["app://page/..%2f..%2fetc/passwd", "app://page/%zz", "https://example.com/"]) {
      arrive(id, url);
      expect((await view({ op: "state" })).url, url).toBe(url);
    }
  });

  it("have no tools that a system's web view can't answer", async () => {
    await open("3000");
    for (const name of ["browser_network", "browser_performance", "browser_heap"]) await expect(tool(name)).rejects.toThrow("isn't there on this system");
    say(orders[0].id, "console", { level: "error", text: "it broke" });
    expect((await tool("browser_console")).output).toBe("[error] it broke");
  });

  it("that aren't running are an error, and leave no empty tab", async () => {
    instead["http://localhost:4000/"] = (id) => say(id, "unreachable", { url: "http://localhost:4000/", why: "refused", words: "Nobody there" });
    await expect(open("4000")).rejects.toThrow("Is the dev server running?");
    expect((await view({ op: "state" })).tabs).toEqual([]);
    expect(orders.at(-1)).toMatchObject({ do: "close" });
  });
});

describe("websites", () => {
  it("aren't opened by an app that can't hold them yet", async () => {
    limitBrowser({ websites: false });
    expect(await open("example.com")).toMatchObject({ elsewhere: "https://example.com/", tabs: [] });
    await expect(tool("browser_open", { url: "https://example.com" })).rejects.toThrow("opens only this computer's servers");
    await expect(open("two words")).rejects.toThrow();
    expect(orders).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("have the proxy as their way, whose password is nowhere else", async () => {
    const s = await open("example.com");
    const first = orders[0] as Extract<Order, { do: "open" }>;
    expect(first).toMatchObject({ do: "open", kind: "web", way: { host: "127.0.0.1", user: "neuralgtr" } });
    expect(first.way!.password.length).toBeGreaterThan(30);
    expect(s).toMatchObject({ kind: "web", url: "https://example.com/" });
    expect(JSON.stringify([s, states])).not.toContain(first.way!.password);
  });

  it("are never shown as a file of the project, whatever their name", async () => {
    await open("https://example.com/");
    for (const url of ["http://app.page/login.html", "http://app.page/..%2f..%2fetc/passwd", "http://app.page/%zz"]) {
      arrive(orders[0].id, url);
      expect((await view({ op: "state" })).url, url).toBe(url);
    }
  });

  it("are pressed and written in only as the site it was decided for", async () => {
    await open("https://shop.example:8443/a");
    const page = new WebContents(fromPartition("persist:browser"));
    void page.loadURL("https://shop.example:8443/a");
    await vi.waitFor(() => expect(page.isLoading()).toBe(false));
    page.sendInputEvent({ type: "mouseUp", x: 1, y: 2, clickCount: 1 });
    await page.insertText("words");
    page.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
    expect(orders.slice(-3)).toEqual([
      { id: page.id, do: "press", site: "https://shop.example:8443", x: 1, y: 2, clicks: 1 },
      { id: page.id, do: "type", site: "https://shop.example:8443", text: "words" },
      { id: page.id, do: "enter", site: "https://shop.example:8443" },
    ]);
    page.close();
  });

  it("say why they didn't open, and a wrong certificate has a name of its own", async () => {
    const why = async (url: string, said: string) => {
      instead[url] = (id) => say(id, "unreachable", { url, why: said, words: "x" });
      return (await open(url)).problem?.kind;
    };
    expect(await why("https://bad.example/", "certificate")).toBe("certificate");
    expect(await why("https://gone.example/", "name")).toBe("notFound");
    expect(await why("https://off.example/", "offline")).toBe("offline");
    expect(await why("https://slow.example/", "late")).toBe("failed");
    instead["https://sly.example/"] = (id) => say(id, "refused", { url: "http://localhost:3000/" });
    expect((await open("https://sly.example/")).problem?.kind).toBe("blocked");
  });

  it("are read by the agent only after a yes, and never as another site than the one asked about", async () => {
    await open("https://bank.example/");
    await expect(tool("browser_read")).rejects.toThrow("didn't allow you");
    answer = 0;
    await tool("browser_open", { url: "https://news.example/" });
    expect((await tool("browser_read")).output).toContain("Words of https://news.example/");
    // The page has gone on by itself, and that one still loads, so nobody has said so yet.
    const id = Object.keys(at).find((k) => at[k] === "https://news.example/")!;
    at[id] = "https://mail.example/inbox";
    say(id, "at", { url: "https://mail.example/inbox", loading: true });
    const before = asked.length;
    const out = await tool("browser_read").catch((e: Error) => e.message);
    expect(out).toContain("went to another site");
    expect(JSON.stringify(out)).not.toContain("Words of");
    await expect(tool("browser_screenshot")).resolves.toMatchObject({ image: expect.any(String) as string });
    // Which it was asked about as the site it is.
    expect(asked.slice(before).map((q) => q.message).join()).toContain("mail.example");
  });

  it("open no window that nobody pressed for", async () => {
    await open("https://example.com/");
    const { id } = orders[0];
    say(id, "window", { url: "https://ads.example/" });
    expect((await view({ op: "state" })).tabs).toHaveLength(1);
    say(id, "window", { url: "http://localhost:3000/", pressed: true });
    expect((await view({ op: "state" })).tabs).toHaveLength(1);
    say(id, "window", { url: "https://more.example/", pressed: true });
    expect((await view({ op: "state" })).tabs).toHaveLength(2);
    expect(orders.at(-1)).toMatchObject({ do: "open", kind: "web", url: "https://more.example/", way: { host: "127.0.0.1" } });
  });
});

it("goes through the company's proxy, but not for what is left out", async () => {
  vi.stubEnv("NEURALGTR_PROXY", "http://it:pw@proxy.corp:8080");
  vi.stubEnv("NEURALGTR_NO_PROXY", "intranet.corp,*.near.corp");
  expect((await companyProxy("example.com"))?.href).toBe("http://it:pw@proxy.corp:8080/");
  for (const host of ["intranet.corp", "a.intranet.corp", "x.near.corp"]) expect(await companyProxy(host), host).toBeNull();
  expect(await companyProxy("notintranet.corp")).not.toBeNull();
  vi.unstubAllEnvs();
});
