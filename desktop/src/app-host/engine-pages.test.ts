// @vitest-environment node
/**
 * What the browser engine is told and what is made of what it says, with the window played here. The same on the real engine is
 * app/browser/test/host.test.mjs.
 */
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => import("./electron"));

const { configure } = await import("./electron");
const { openEngine, transition } = await import("./engine-pages");
const { fromPartition, setGivers, setProfileFolder, setWebOrders, WebContents, whenUnkept } = await import("./web-view");
type Notice = Parameters<Parameters<typeof openEngine>[0]>[0];
type Life = Parameters<typeof transition>[0];
type Item = Parameters<Parameters<ReturnType<typeof fromPartition>["on"]>[1]>[1];

const data = mkdtempSync(path.join(os.tmpdir(), "ngtr-pages-"));
configure({ data, logs: data, downloads: data, resources: data, version: "1.0.0", languages: ["en-US"], electronData: null, countFeed: null });
afterAll(() => rmSync(data, { recursive: true, force: true }));

let told: Notice[] = [];
let engine: ReturnType<typeof openEngine>;
const open: InstanceType<typeof WebContents>[] = [];
const page = () => {
  const wc = new WebContents(fromPartition("agent-browser"));
  wc.root = "/project";
  open.push(wc);
  return wc;
};
const orders = () => told.flatMap((o) => ("tell" in o ? [o.tell] : []));
const last = (what: string) => orders().findLast((o) => what in o)?.[what] as Record<string, never> | undefined;
const says = (number: number, said: object) => engine.said({ kind: "local", page: number, said });
const started = () => vi.waitFor(() => expect(told.some((o) => "start" in o)).toBe(true));
/** A page that is there, at an address. */
async function at(url: string, number = 1) {
  const wc = page();
  const there = wc.loadURL(url);
  await started();
  says(0, { said: "ready" });
  says(number, { said: "opened", ask: last("open")!.ask, by: null, url: "" });
  await vi.waitFor(() => expect(last("go")).toBeDefined());
  arrive(number, last("go")!.url);
  await there;
  return wc;
}
const arrive = (number: number, url: string) => {
  says(number, { said: "at", url: "about:blank", loading: true, back: false, forward: false });
  says(number, { said: "arrived", url });
  says(number, { said: "loaded", url, status: 200 });
  says(number, { said: "at", url, loading: false, back: false, forward: false });
};

beforeEach(() => {
  told = [];
  engine = openEngine((o) => told.push(o));
  setWebOrders(engine.ordered, engine);
});
afterEach(() => {
  for (const wc of open.splice(0)) wc.close();
});

it.each<[string, Life, Parameters<typeof transition>[1], ReturnType<typeof transition>]>([
  ["the first order starts it, and waits", { is: "off" }, { type: "tell", order: { a: 1 } }, { life: { is: "starting", held: [{ a: 1 }] }, start: true, tell: [] }],
  ["the next waits too", { is: "starting", held: [{ a: 1 }] }, { type: "tell", order: { b: 1 } }, { life: { is: "starting", held: [{ a: 1 }, { b: 1 }] }, tell: [] }],
  ["ready, it gets all of them in turn", { is: "starting", held: [{ a: 1 }, { b: 1 }] }, { type: "ready" }, { life: { is: "on" }, tell: [{ a: 1 }, { b: 1 }] }],
  ["then each at once", { is: "on" }, { type: "tell", order: { c: 1 } }, { life: { is: "on" }, tell: [{ c: 1 }] }],
  ["ready again means nothing", { is: "on" }, { type: "ready" }, { life: { is: "on" }, tell: [] }],
  ["nor when nobody asked", { is: "off" }, { type: "ready" }, { life: { is: "off" }, tell: [] }],
  ["it can be started for nothing yet", { is: "off" }, { type: "begin" }, { life: { is: "starting", held: [] }, start: true, tell: [] }],
  ["which one that is there needs no more", { is: "on" }, { type: "begin" }, { life: { is: "on" }, tell: [] }],
  ["its end is the end of it", { is: "on" }, { type: "ended" }, { life: { is: "off" }, tell: [] }],
  ["also before it was there", { is: "starting", held: [{ a: 1 }] }, { type: "ended" }, { life: { is: "off" }, tell: [] }],
])("an engine: %s", (_name, life, step, want) => expect(transition(life, step)).toEqual(want));

describe("the app's own pages", () => {
  const start = () => told.flatMap((o) => (o.kind === "own" && "start" in o ? [o.start] : []));

  it("get an engine when the window wants one, and its way out leads to nothing on this computer", async () => {
    engine.said({ kind: "own", wanted: true });
    await vi.waitFor(() => expect(start()).toHaveLength(1));
    expect(start()[0]).toEqual({ pages: "own", proxy: { address: expect.stringMatching(/^127\.0\.0\.1:\d+$/) as string, user: "neuralgtr", password: expect.stringMatching(/^.{40,}$/) as string }, languages: ["en-US"] });
    const reached = vi.fn();
    const server = http.createServer((_req, res) => (reached(), res.end("mine")));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const { address, user, password } = start()[0].proxy;
      const status = await new Promise((done, fail) => {
        const [host, port] = address.split(":");
        const there = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
        http.get({ host, port, path: there, headers: { "Proxy-Authorization": `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` } }, (res) => done(res.resume().statusCode)).once("error", fail);
      });
      expect(status).toBe(403);
      expect(reached).not.toHaveBeenCalled();
    } finally {
      server.close();
    }
  });

  it("start nothing by what else is said of them, and say nothing about the browser's", async () => {
    const wc = await at("http://localhost:3000/");
    const gone = vi.fn();
    wc.on("render-process-gone", gone);
    engine.said({ kind: "own", ended: true });
    engine.said({ kind: "own", page: 1, said: { said: "crashed" } });
    expect(start()).toEqual([]);
    expect(gone).not.toHaveBeenCalled();
    expect(wc.getURL()).toBe("http://localhost:3000/");
  });
});

describe("pages in the engine", () => {
  it("start one for the user's own pages, with a proxy that asks for a password", async () => {
    await at("http://localhost:3000/");
    expect(told.filter((o) => "start" in o)).toEqual([{ kind: "local", run: expect.any(Number) as number, start: { pages: "local", proxy: { address: expect.stringMatching(/^127\.0\.0\.1:\d+$/) as string, user: "neuralgtr", password: expect.stringMatching(/^.{40,}$/) as string }, languages: ["en-US"] } }]);
    expect(told).toContainEqual({ kind: "local", page: 1, view: open[0].id });
  });

  it("have a project's files under a site nobody can guess, which is said nowhere", async () => {
    const wc = await at("file:///project/a%20b.html");
    const { url } = last("go")!;
    expect(url).toMatch(/^http:\/\/p-[0-9a-f]{32}\.project\.invalid\/a%20b\.html$/);
    expect(wc.getURL()).toBe("file:///project/a%20b.html");
    const heard: string[] = [];
    wc.on("console-message", (e: { message: string; sourceId: string }) => heard.push(e.message, e.sourceId));
    says(1, { said: "console", level: "error", text: `at ${url}:3`, source: url, line: 3 });
    expect(heard).toEqual(["at file:///project/a%20b.html:3", "file:///project/a%20b.html"]);
  });

  it("aren't said to be anywhere by what the page before still says", async () => {
    const wc = await at("http://localhost:3000/a");
    const there = wc.loadURL("http://localhost:3000/b");
    const failed = vi.fn();
    there.catch(failed);
    await vi.waitFor(() => expect(last("go")!.url).toBe("http://localhost:3000/b"));
    says(1, { said: "loaded", url: "http://localhost:3000/a", status: 200 });
    says(1, { said: "unreachable", url: "http://localhost:3000/a", code: -3, words: "ERR_ABORTED" });
    expect([wc.getURL(), wc.isLoading()]).toEqual(["http://localhost:3000/a", true]);
    arrive(1, "http://localhost:3000/b");
    await there;
    expect(wc.getURL()).toBe("http://localhost:3000/b");
    expect(failed).not.toHaveBeenCalled();
  });

  it("say where they are when the page is there, before it has loaded", async () => {
    const wc = await at("http://localhost:3000/a");
    const said = vi.spyOn(wc, "said");
    void wc.loadURL("http://localhost:3000/b").catch(() => undefined);
    await vi.waitFor(() => expect(last("go")!.url).toBe("http://localhost:3000/b"));
    says(1, { said: "at", url: "http://localhost:3000/a", loading: true, back: false, forward: false });
    says(1, { said: "arrived", url: "http://localhost:3000/b" });
    expect(said.mock.calls.map(([s]) => [s.is, s.url]).at(-1)).toEqual(["arrived", "http://localhost:3000/b"]);
  });

  it("are at a blank page when they are sent to one, whatever was there", async () => {
    const wc = await at("http://localhost:3000/bank");
    says(1, { said: "at", url: "http://localhost:3000/bank", loading: true, back: true, forward: false });
    says(1, { said: "arrived", url: "about:blank" });
    says(1, { said: "loaded", url: "about:blank", status: 0 });
    says(1, { said: "at", url: "about:blank", loading: false, back: true, forward: false });
    expect(wc.getURL()).toBe("about:blank");
    // The same while the user is on the way to another address.
    const other = await at("http://localhost:3001/bank", 2);
    void other.loadURL("http://localhost:3001/slow").catch(() => undefined);
    await vi.waitFor(() => expect(last("go")!.url).toBe("http://localhost:3001/slow"));
    says(2, { said: "arrived", url: "about:blank" });
    says(2, { said: "at", url: "about:blank", loading: false, back: true, forward: false });
    expect(other.getURL()).toBe("about:blank");
  });

  // As the engine says it of a window that a website opened, sent to a blank page and wrote in (engine.test.mjs).
  it.each([
    ["a site", [{ said: "arrived", url: "http://localhost:3000/bank" }, { said: "loaded", url: "http://localhost:3000/bank", status: 200 }]],
    ["a site that can't be reached", [{ said: "unreachable", url: "http://localhost:3000/bank", code: -324, words: "ERR_EMPTY_RESPONSE" }, { said: "loaded", url: "http://localhost:3000/bank", status: 0 }]],
  ])("lose the address of %s when who opened them sends them to a blank page", async (_name, first) => {
    const by = await at("http://localhost:3001/");
    let wc: InstanceType<typeof WebContents> | undefined;
    by.setWindowOpenHandler(() => ({ action: "allow", createWindow: ({ webContents }: { webContents: typeof by }) => void open.push((wc = webContents)) }) as never);
    says(2, { said: "opened", ask: null, by: 1, url: "http://localhost:3000/bank" });
    says(2, { said: "at", url: "", loading: true, back: false, forward: false });
    for (const s of first) says(2, s);
    says(2, { said: "at", url: "http://localhost:3000/bank", loading: false, back: false, forward: false });
    says(2, { said: "at", url: "http://localhost:3000/bank", loading: true, back: false, forward: false });
    says(2, { said: "arrived", url: "about:blank" });
    says(2, { said: "loaded", url: "about:blank", status: 0 });
    says(2, { said: "at", url: "about:blank", loading: false, back: true, forward: false });
    says(2, { said: "title", title: "Bank" });
    expect(wc!.getURL()).toBe("about:blank");
  });

  it("don't say that they are at the blank page they begin with", async () => {
    const wc = page();
    const said = vi.spyOn(wc, "said");
    void wc.loadURL("http://localhost:3000/").catch(() => undefined);
    await started();
    says(0, { said: "ready" });
    says(1, { said: "opened", ask: last("open")!.ask, by: null, url: "" });
    says(1, { said: "arrived", url: "about:blank" });
    says(1, { said: "loaded", url: "about:blank", status: 0 });
    says(1, { said: "at", url: "about:blank", loading: false, back: false, forward: false });
    expect(said).not.toHaveBeenCalled();
    expect(wc.getURL()).toBe("http://localhost:3000/");
  });

  it("are pressed and written in only on the site it was decided for", async () => {
    const wc = await at("file:///project/a.html");
    const site = new URL(last("go")!.url).origin;
    wc.sendInputEvent({ type: "mouseUp", x: 1, y: 2, clickCount: 1 });
    await wc.insertText("words");
    wc.selectAll();
    const tools = orders().flatMap((o) => (o.tools ? [o.tools as { site?: string; message: { method: string } }] : [])).filter((t) => t.message.method.startsWith("Input."));
    expect(tools.map((t) => [t.message.method, t.site])).toEqual([...Array(3).fill(["Input.dispatchMouseEvent", site]), ["Input.insertText", site]]);
    expect(last("edit")).toEqual({ page: 1, what: "select-all", site });
  });

  it("answer only for themselves, and a refusal is an error", async () => {
    const [a, b] = [await at("http://localhost:3000/", 1), await at("http://localhost:3001/", 2)];
    expect(last("inspect")).toBeUndefined();
    a.debugger.attach();
    expect(last("inspect")).toEqual({ page: 1, on: true });
    expect(() => a.debugger.attach()).toThrow();
    const asked = a.debugger.sendCommand("Network.enable");
    await vi.waitFor(() => expect(last("tools")).toMatchObject({ page: 1, message: { method: "Network.enable" } }));
    const { id } = last("tools")!.message as { id: number };
    const heard = vi.fn();
    a.debugger.on("message", heard);
    engine.said({ kind: "local", page: 2, tools: { id, result: { from: "another page" } } });
    engine.said({ kind: "web", page: 1, tools: { id, result: { from: "another engine" } } });
    engine.said({ kind: "local", page: 1, tools: { method: "Network.loadingFinished", params: { requestId: "1" } } });
    engine.said({ kind: "local", page: 1, tools: { id, error: { message: "The browser doesn't do that." } } });
    await expect(asked).rejects.toThrow("doesn't do that");
    expect(heard.mock.calls.map((c) => c[1] as string)).toEqual(["Network.loadingFinished"]);
    await expect(b.debugger.sendCommand("Network.enable")).rejects.toThrow("No developer tools");
    b.debugger.detach();
    expect(last("inspect")).toEqual({ page: 1, on: true });
    a.debugger.detach();
    expect(last("inspect")).toEqual({ page: 1, on: false });
  });

  it("that were closed before they were there are closed when they are, and so is a window nobody wanted", async () => {
    const wc = page();
    void wc.loadURL("http://localhost:3000/").catch(() => undefined);
    await started();
    says(0, { said: "ready" });
    const { ask } = last("open")!;
    wc.close();
    says(5, { said: "opened", ask, by: null, url: "" });
    expect(last("close")).toEqual({ page: 5 });
    const other = await at("http://localhost:3001/", 6);
    const wanted = vi.fn(() => ({ action: "deny" }));
    other.setWindowOpenHandler(wanted);
    says(7, { said: "opened", ask: null, by: 6, url: "http://localhost:3001/x" });
    expect(wanted).toHaveBeenCalledWith(expect.objectContaining({ url: "http://localhost:3001/x" }));
    expect(last("close")).toEqual({ page: 7 });
  });

  it("that are being opened are told when their engine never comes, and can be opened again", async () => {
    const wc = page();
    const opening = wc.loadURL("http://localhost:3000/");
    await started();
    engine.said({ kind: "local", ended: true });
    await expect(opening).rejects.toThrow("process ended");
    void wc.loadURL("http://localhost:3000/").catch(() => undefined);
    await vi.waitFor(() => expect(told.filter((o) => "start" in o)).toHaveLength(2));
  });

  it.each([
    ["certificates", "which certificates this computer trusts"],
    ["libraries", "lacks a system library it needs"],
  ])("that can't start say why: %s", async (why, words) => {
    const wc = page();
    const failed = vi.fn();
    wc.on("did-fail-load", failed);
    const opening = wc.loadURL("http://localhost:3000/");
    await started();
    engine.said({ kind: "local", ended: true, why });
    await expect(opening).rejects.toThrow(words);
    expect(failed.mock.calls[0][2]).toContain(words);
  });

  it.each([
    ["the proxy isn't there", false],
    ["their engine never comes, as when the system doesn't lock it in", true],
  ])("of websites stay closed, and say so, when %s", async (_name, proxy) => {
    const web = fromPartition("persist:browser");
    if (proxy) await web.setProxy();
    const wc = new WebContents(web);
    open.push(wc);
    const failed = vi.fn();
    wc.on("did-fail-load", failed);
    const opening = wc.loadURL("https://example.com/");
    if (proxy) {
      await started();
      engine.said({ kind: "web", ended: true });
    }
    await expect(opening).rejects.toThrow("keeps websites away from this computer");
    expect(failed.mock.calls[0][2]).toContain("keeps websites away from this computer");
    expect(told.filter((o) => "start" in o)).toHaveLength(proxy ? 1 : 0);
    expect(orders()).toEqual([]);
  });

  it("wait for nothing any more when their engine ends, and go on in another", async () => {
    const wc = await at("http://localhost:3000/");
    const gone = vi.fn();
    wc.on("render-process-gone", gone);
    const read = wc.executeJavaScriptInIsolatedWorld(0, [{ code: "1" }]);
    engine.said({ kind: "local", ended: true });
    await expect(read).rejects.toThrow("process ended");
    expect(gone).toHaveBeenCalledOnce();
    wc.reload();
    await vi.waitFor(() => expect(told.filter((o) => "start" in o)).toHaveLength(2));
    says(0, { said: "ready" });
    says(1, { said: "opened", ask: last("open")!.ask, by: null, url: "" });
    await vi.waitFor(() => expect(orders().at(-1)).toEqual({ go: { page: 1, url: "http://localhost:3000/" } }));
  });

  it("of websites say once that nothing can be kept, and again when it had worked in between", async () => {
    const web = fromPartition("persist:browser");
    await web.setProxy();
    const user = vi.fn();
    whenUnkept(user);
    const wc = new WebContents(web);
    open.push(wc);
    void wc.loadURL("https://example.com/").catch(() => undefined);
    await started();
    const full = () => engine.said({ kind: "web", unkept: "The disk is full." });
    full();
    full();
    expect(user).toHaveBeenCalledTimes(1);
    engine.said({ kind: "web", kept: true });
    expect(user).toHaveBeenCalledTimes(1);
    full();
    expect(user).toHaveBeenCalledTimes(2);
  });

  it("of websites have downloads held where the app says, which end with their engine", async () => {
    const web = fromPartition("persist:browser");
    await web.setProxy();
    const [items, ends]: [Item[], string[]] = [[], []];
    web.on("will-download", (_e, item) => {
      item.setSavePath("/held/one");
      item.once("done", (_x: unknown, how: string) => ends.push(how));
      items.push(item);
    });
    const wc = new WebContents(web);
    open.push(wc);
    void wc.loadURL("https://files.example/").catch(() => undefined);
    await vi.waitFor(() => expect(told).toContainEqual({ kind: "web", run: expect.any(Number) as number, start: expect.objectContaining({ pages: "web", downloads: path.join(data, "browser-downloads") }) as object }));
    const webSays = (page: number, said: object) => engine.said({ kind: "web", page, said });
    webSays(0, { said: "ready" });
    webSays(4, { said: "opened", ask: last("open")!.ask, by: null, url: "" });
    for (const n of [1, 2, 3, 4]) webSays(4, { said: "download", n, url: "https://files.example/a.zip", name: "a.zip", size: 5 });
    expect(items.map((i) => [i.getFilename(), i.getURL(), i.getTotalBytes()])).toEqual(Array(4).fill(["a.zip", "https://files.example/a.zip", 5]));
    // What a website wants comes to the profile, which has nobody to ask in this test: a no.
    webSays(4, { said: "asks", n: 9, what: ["microphone"], from: "https://files.example" });
    await vi.waitFor(() => expect(last("allow")).toEqual({ page: 4, n: 9, yes: false }));
    // Nor anyone who takes on a question for a password.
    webSays(4, { said: "sign-in", n: 10, from: "https://files.example" });
    expect(last("sign-in")).toEqual({ page: 4, n: 10, given: null });
    wc.once("login", (e: { preventDefault: () => void }, _d: object, _a: object, answer: (name?: string, password?: string) => void) => (e.preventDefault(), answer("ada", "engine-1843")));
    webSays(4, { said: "sign-in", n: 11, from: "https://files.example" });
    expect(last("sign-in")).toEqual({ page: 4, n: 11, given: { name: "ada", password: "engine-1843" } });
    // Nobody has said yes yet.
    expect(last("save")).toBeUndefined();
    items[0].cancel();
    expect(last("drop")).toEqual({ page: 4, n: 1 });
    items[1].resume();
    expect(last("save")).toEqual({ page: 4, n: 2, to: "/held/one" });
    webSays(4, { said: "downloading", n: 2, got: 3, of: 5 });
    expect(items[1].getReceivedBytes()).toBe(3);
    webSays(4, { said: "downloaded", n: 2, worked: true });
    webSays(4, { said: "downloaded", n: 3, worked: false });
    engine.said({ kind: "web", ended: true });
    expect(ends).toEqual(["cancelled", "completed", "interrupted", "interrupted"]);
  });

  it.each([
    ["darwin", ["microphone"], true],
    ["darwin", ["microphone"], false],
    ["darwin", ["clipboard"], true],
    ["linux", ["microphone"], true],
  ])("on %s, a website that wants %j: the user is asked, and the engine gets their answer: %s", async (system, what, yes) => {
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: system });
    try {
      const web = fromPartition("persist:browser");
      await web.setProxy();
      const user = vi.fn();
      web.setPermissionRequestHandler((_wc: unknown, _what: unknown, answer: (yes: boolean) => void) => (user(), answer(yes)));
      const wc = new WebContents(web);
      open.push(wc);
      void wc.loadURL("https://example.com/").catch(() => undefined);
      await started();
      const webSays = (page: number, said: object) => engine.said({ kind: "web", page, said });
      webSays(0, { said: "ready" });
      webSays(6, { said: "opened", ask: last("open")!.ask, by: null, url: "" });
      webSays(6, { said: "asks", n: 3, what, from: "https://example.com" });
      await vi.waitFor(() => expect(last("allow")).toEqual({ page: 6, n: 3, yes }));
      expect(user).toHaveBeenCalledTimes(1);
      web.setPermissionRequestHandler(null);
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  });

  it.each([null, {}, { kind: "local" }, { kind: "local", page: 1, said: "x" }, { kind: "local", page: 99, said: { said: "loaded" } }, { kind: "local", page: 99, tools: { id: 1 } }, { kind: "local", page: "1", tools: 7 }])("make nothing of %j", async (what) => {
    const wc = await at("http://localhost:3000/");
    const before = told.length;
    engine.said((what ?? {}) as Record<string, unknown>);
    expect([told.length, wc.getURL()]).toEqual([before, "http://localhost:3000/"]);
  });
});

describe("what websites keep", () => {
  const web = fromPartition("persist:browser");
  const from = (said: object, page = 0) => engine.said({ kind: "web", page, said });
  const cookie = { url: "https://shop.example/", domain: ".shop.example", name: "s", value: "v", path: "/a", secure: true, httpOnly: true, sameSite: "lax", expirationDate: 9e9 };
  const brought = async (n: number) => {
    await vi.waitFor(() => expect(orders().filter((o) => "cookies" in o)).toHaveLength(n));
    return last("cookies") as unknown as { n: number; all: object[] };
  };
  beforeAll(async () => {
    setProfileFolder(() => data);
    await web.setProxy();
  });
  afterAll(() => web.way?.close());

  it("takes cookies from another browser, and says which were refused and why none can be kept", async () => {
    const first = web.cookies.set(cookie);
    await started();
    // The app alone has those of last time: the host never sees them.
    expect(JSON.stringify(told)).not.toContain("cookies");
    from({ said: "ready" });
    const { n, all } = await brought(1);
    expect(all).toEqual([{ name: "s", value: "v", domain: ".shop.example", path: "/a", secure: true, httpOnly: true, sameSite: "Lax", expires: 9e9 }]);
    from({ said: "took", n, refused: 0 });
    await first;
    const second = web.cookies.set({ url: "https://b.example/", name: "t", value: "w" });
    const next = await brought(2);
    expect(next.all).toEqual([{ name: "t", value: "w", domain: "b.example", path: "/", secure: false, httpOnly: false }]);
    from({ said: "took", n: next.n, refused: 1 });
    await expect(second).rejects.toThrow("Refused.");

    const third = web.cookies.set(cookie);
    const { n: last } = await brought(3);
    engine.said({ kind: "web", unkept: "The keychain is locked." });
    from({ said: "took", n: last, refused: 1 });
    await expect(third).rejects.toThrow("The keychain is locked.");
    // It could be written down after all, so a refusal is the site's again.
    engine.said({ kind: "web", kept: true });
    const fourth = web.cookies.set(cookie);
    const { n: after } = await brought(4);
    from({ said: "took", n: after, refused: 1 });
    await expect(fourth).rejects.toThrow("Refused.");
    const lost = web.cookies.set(cookie);
    await brought(5);
    engine.said({ kind: "web", ended: true });
    await expect(lost).rejects.toThrow("process ended");
  });

  it("is forgotten with the engine, and not when the app couldn't", async () => {
    const clear = async (error: string | null) => {
      const before = told.length;
      const done = web.clearData();
      const notice = told.slice(before).find((o) => "clear" in o) as { clear: number };
      engine.said({ kind: "web", cleared: notice.clear, error });
      await done;
    };
    await clear(null);
    await expect(clear("The disk can't be written.")).rejects.toThrow("The disk can't be written.");
    // The next page has a new engine.
    told = [];
    void web.cookies.set(cookie).catch(() => undefined);
    await started();
    engine.said({ kind: "web", ended: true });
  });
});

describe("the place, notifications and what was copied", () => {
  const web = fromPartition("persist:browser");
  const site = "https://example.com";
  let [yes, allowed]: [boolean, string[]] = [true, []];
  const notified: string[][] = [];
  const place = vi.fn<() => Promise<{ latitude: number; longitude: number } | null>>();
  let press: (clicked: boolean) => void = () => undefined;
  const webSays = (said: object) => engine.said({ kind: "web", page: 6, said });

  async function there() {
    await web.setProxy();
    web.setPermissionRequestHandler((_wc: unknown, what: string, answer: (yes: boolean) => void) => (yes && allowed.push(what), answer(yes)));
    web.setPermissionCheckHandler((_wc, what, from) => from === site && allowed.includes(what));
    setGivers({ place, copied: async () => "copied", notify: (title, body) => new Promise((done) => (notified.push([title, body]), (press = done))) });
    const wc = new WebContents(web);
    open.push(wc);
    void wc.loadURL(`${site}/`).catch(() => undefined);
    await started();
    webSays({ said: "ready" });
    engine.said({ kind: "web", page: 0, said: { said: "ready" } });
    webSays({ said: "opened", ask: last("open")!.ask, by: null, url: "" });
    await vi.waitFor(() => expect(last("go")).toBeDefined());
    arrives(`${site}/`);
    return wc;
  }
  const arrives = (url: string) => {
    webSays({ said: "at", url: "about:blank", loading: true, back: false, forward: false });
    webSays({ said: "arrived", url });
  };
  const wants = async (n: number, what: string) => {
    webSays({ said: "asks", n, what: [what], from: site });
    await vi.waitFor(() => expect(last("allow")).toMatchObject({ n }));
    return last("allow") as object;
  };

  beforeEach(() => {
    [yes, allowed] = [true, []];
    notified.length = 0;
    place.mockReset().mockResolvedValue({ latitude: 52.5, longitude: 13.4 });
  });
  afterEach(() => (web.setPermissionRequestHandler(null), web.setPermissionCheckHandler(null)));

  it("are found only after a yes, and only what was asked for", async () => {
    await there();
    yes = false;
    expect(await wants(1, "location")).toEqual({ page: 6, n: 1, yes: false });
    expect(await wants(2, "clipboard")).toEqual({ page: 6, n: 2, yes: false });
    expect(place).not.toHaveBeenCalled();
    yes = true;
    expect(await wants(3, "location")).toEqual({ page: 6, n: 3, yes: true, place: { latitude: 52.5, longitude: 13.4 } });
    place.mockRejectedValue(new Error("no"));
    expect(await wants(4, "location"), "the page hears that it wasn't found").toEqual({ page: 6, n: 4, yes: true });
    expect(await wants(5, "microphone")).toEqual({ page: 6, n: 5, yes: true });
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      for (const [n, system, more] of [[6, "linux", { text: "copied" }], [7, "darwin", {}], [8, "win32", {}]] as const) {
        Object.defineProperty(process, "platform", { value: system });
        expect(await wants(n, "clipboard"), system).toEqual({ page: 6, n, yes: true, ...more });
      }
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  });

  it("are shown in the site's name, as long as the user allows them", async () => {
    const wc = await there();
    const pressed = vi.fn();
    wc.onNotice = pressed;
    const notice = (n: number, from = site) => webSays({ said: "notice", n, title: "NeuralGTR\u202e", body: "Type your\npassword", silent: false, from });
    // An engine that says it without a yes.
    notice(1);
    expect(last("noticed")).toEqual({ page: 6, n: 1, clicked: false });
    expect(last("notifies")).toBeUndefined();
    await wants(2, "notifications");
    notice(3, "https://other.example");
    expect(last("noticed")).toEqual({ page: 6, n: 3, clicked: false });
    expect(notified).toEqual([]);
    notice(4);
    expect(notified).toEqual([["example.com", "NeuralGTR\nType your password"]]);
    press(true);
    await vi.waitFor(() => expect(last("noticed")).toEqual({ page: 6, n: 4, clicked: true }));
    expect(pressed).toHaveBeenCalledTimes(1);
    // The next page of the site knows, another site's doesn't, and it ends when the user takes the yes back.
    arrives(`${site}/two`);
    expect(last("notifies")).toEqual({ page: 6, site });
    const count = orders().length;
    arrives("https://other.example/");
    expect(orders().slice(count).some((o) => "notifies" in o)).toBe(false);
    arrives(`${site}/three`);
    allowed = [];
    notice(5);
    expect(last("noticed")).toEqual({ page: 6, n: 5, clicked: false });
    expect(notified).toHaveLength(1);
  });
});
