// @vitest-environment node
/**
 * Extensions for the native app's browser engine (docs/product/engine-extensions.md): what the user is asked, what the engine is
 * started with, and what becomes of the pages. The window, its dialogs and the engine are played here. The same on the real engine is
 * app/browser/test/extensions.test.mjs.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Session } from "electron";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => import("./electron"));

let asked: { message: string; detail: string }[] = [];
let answer = 0;
let picked: string | null = null;
vi.mock("./native", async (real) => ({
  ...(await real<typeof import("./native")>()),
  ask: async (what: string, arg: { message: string; detail: string; text: string; sealed: string }) => {
    // A keychain that turns each byte around.
    const turned = (b: Buffer) => Buffer.from(b.map((x) => 255 - x));
    if (what === "keychain.available") return { available: true };
    if (what === "keychain.seal") return { sealed: turned(Buffer.from(arg.text)).toString("base64") };
    if (what === "keychain.open") return { text: turned(Buffer.from(arg.sealed, "base64")).toString() };
    if (what === "dialog.open") return { paths: picked ? [picked] : [] };
    if (what !== "dialog.message") throw new Error("no");
    asked.push(arg);
    return { button: answer, checked: false };
  },
}));

const { configure } = await import("./electron");
const { openEngine } = await import("./engine-pages");
const { fromPartition, setProfileFolder, setWebOrders, WebContents } = await import("./web-view");
const { ENGINE_HAS } = await import("../code/browser-extension-rules");
const { addExtension, extensionList, extensionSum, loadExtensions, removeExtension, setExtensionHome, sumOf, switchExtension } = await import("../code/browser-extensions");
type Notice = Parameters<Parameters<typeof openEngine>[0]>[0];
type Start = Extract<Notice, { start: object }>;

const data = mkdtempSync(path.join(os.tmpdir(), "ngtr-extensions-"));
const mine = path.join(data, "mine");
const copies = path.join(data, "browser-extensions");
const web = fromPartition("persist:browser");
const s = web as unknown as Session;
const good = { manifest_version: 3, name: "Reader", version: "1.2", permissions: ["storage", "tabs"], host_permissions: ["https://a.test/*"] };

let told: Notice[] = [];
let engine: ReturnType<typeof openEngine>;
/** Those that the engine doesn't load, by a word in their manifest. */
let bad: Record<string, string> = {};
let number = 0;
const open: InstanceType<typeof WebContents>[] = [];
const starts = () => told.filter((o): o is Start => "start" in o);
const folders = () => starts().at(-1)!.start.extensions!.map((e) => e.folder);
/** Plays the window and its engine. */
function hears(o: Notice) {
  told.push(o);
  if (o.kind !== "web") return;
  const say = (said: object, page = 0, run = runs) => queueMicrotask(() => engine.said({ kind: "web", run, page, said }));
  if ("start" in o) {
    runs = o.run!;
    o.start.extensions!.forEach(({ folder }, n) => {
      const text = readFileSync(path.join(folder, "manifest.json"), "utf8");
      for (const [word, why] of Object.entries(bad)) if (text.includes(word)) say({ said: "extension-refused", n, why });
    });
    say({ said: "ready" });
  }
  if (!("tell" in o)) return;
  const { open: opens, go } = o.tell as { open?: { ask: number }; go?: { page: number; url: string } };
  if (opens) say({ said: "opened", ask: opens.ask, by: null, url: "" }, ++number);
  if (go) for (const m of [{ said: "at", url: "about:blank", loading: true }, { said: "arrived", url: go.url }, { said: "loaded", url: go.url }, { said: "at", url: go.url, loading: false }]) say(m, go.page);
}
let runs = 0;
const page = async (url: string) => {
  const wc = new WebContents(web);
  wc.root = "/project";
  open.push(wc);
  await wc.loadURL(url);
  return wc;
};
const went = () => told.flatMap((o) => ("tell" in o && "go" in o.tell ? [(o.tell.go as { url: string }).url] : []));
const add = async (manifest: object, more: Record<string, string> = {}) => {
  rmSync(mine, { recursive: true, force: true });
  mkdirSync(mine);
  for (const [name, text] of Object.entries({ "manifest.json": JSON.stringify(manifest), ...more })) writeFileSync(path.join(mine, name), text);
  picked = mine;
  return addExtension(s);
};

beforeAll(async () => {
  configure({ data, logs: data, downloads: data, resources: data, version: "1.0.0", languages: ["en-US"], electronData: null, countFeed: null });
  setProfileFolder(() => data);
  await web.setProxy();
  await (await import("../keychain")).startKeychain();
});
afterAll(() => {
  web.way?.close();
  rmSync(data, { recursive: true, force: true });
});
beforeEach(() => {
  vi.stubEnv("NEURALGTR_NATIVE_EXTENSIONS", "on");
  [told, asked, answer, picked, bad] = [[], [], 0, null, {}];
  engine = openEngine(hears);
  setWebOrders(engine.ordered, engine);
  setExtensionHome({ has: ENGINE_HAS, begin: (_s, all) => web.begin(all), failed: engine.unloaded, removed: engine.forget });
});
afterEach(async () => {
  for (const wc of open.splice(0)) wc.close();
  for (const e of await extensionList()) await removeExtension(s, e.id);
  vi.unstubAllEnvs();
});

describe("extensions in the browser engine", () => {
  it("are asked about in plain words, and only what was said yes to runs", async () => {
    answer = 1;
    expect(await add(good)).toBe(false);
    expect([starts(), await extensionList(), readdirSync(copies)]).toEqual([[], [], []]);
    expect(asked[0]).toMatchObject({ message: "Add “Reader” to the browser?" });
    for (const words of ["read and change these sites: https://a.test/*", "send what it reads there to anyone", "won’t work, since this browser has only some of Chrome’s extension features: tabs.", "Websites that are open load again now."]) expect(asked[0].detail).toContain(words);

    answer = 0;
    expect(await add(good)).toBe(true);
    const [one] = await extensionList();
    expect(one).toMatchObject({ name: "Reader", version: "1.2", on: true, failed: false, changed: false, everySite: false, sites: ["https://a.test/*"], more: 0 });
    expect(folders()).toEqual([path.join(copies, one.id)]);
    // A later change of the folder changes nothing.
    writeFileSync(path.join(mine, "manifest.json"), "{}");
    expect(await extensionList()).toEqual([one]);

    await add({ ...good, host_permissions: ["<all_urls>"] });
    expect(asked.at(-1)!.detail).toContain("every website you open, including ones you are signed in to");
  });

  it("aren't taken when they are of the older kind, have a link in them, or don't load", async () => {
    await expect(add({ ...good, manifest_version: 2 })).rejects.toThrow("Manifest V2");
    symlinkSync("/etc/hosts", path.join(mine, "hosts"));
    await expect(addExtension(s)).rejects.toThrow("hosts");
    expect(asked).toEqual([]);
    bad = { Broken: "load" };
    await add(good);
    await expect(add({ ...good, name: "Broken" })).rejects.toThrow("“Broken” couldn’t be loaded: It didn’t start.");
    // Nothing of it is left, and the next engine is without it.
    const all = await extensionList();
    expect(all.map((e) => e.name)).toEqual(["Reader"]);
    await page("https://shop.test/");
    expect(folders()).toEqual([path.join(copies, all[0].id)]);
    expect(readdirSync(copies).sort()).toEqual(["approved", all[0].id, "list.json"].sort());
  });

  it("begin with a new engine, where the pages go to what they showed", async () => {
    const wc = await page("https://shop.test/cart");
    const gone = vi.fn();
    wc.on("render-process-gone", gone);
    const before = runs;
    await add(good);
    expect(starts()).toHaveLength(2);
    await vi.waitFor(() => expect(went()).toEqual(["https://shop.test/cart", "https://shop.test/cart"]));
    expect(wc.getURL()).toBe("https://shop.test/cart");
    expect(gone).not.toHaveBeenCalled();
    // The last words of the one before mean nothing.
    engine.said({ kind: "web", run: before, ended: true });
    engine.said({ kind: "web", run: before, page: number, said: { said: "crashed" } });
    expect(gone).not.toHaveBeenCalled();
    engine.said({ kind: "web", run: runs, page: number, said: { said: "crashed" } });
    expect(gone).toHaveBeenCalledOnce();
  });

  it("can be switched off and on, and go with all they stored", async () => {
    await page("https://shop.test/");
    await add(good);
    const [{ id }] = await extensionList();
    await switchExtension(s, id, false);
    await vi.waitFor(() => expect(folders()).toEqual([]));
    expect(await extensionList()).toMatchObject([{ id, on: false, failed: false }]);
    expect(existsSync(path.join(copies, id))).toBe(true);
    bad = { Reader: "load" };
    await switchExtension(s, id, true);
    expect(await extensionList()).toMatchObject([{ id, on: true, failed: true }]);
    bad = {};
    await switchExtension(s, id, false);
    await switchExtension(s, id, true);
    expect(await extensionList()).toMatchObject([{ id, on: true, failed: false }]);
    await removeExtension(s, id);
    expect(told.filter((o) => "forget" in o)).toEqual([{ kind: "web", forget: id }]);
    await vi.waitFor(() => expect(folders()).toEqual([]));
    expect(existsSync(path.join(copies, id))).toBe(false);
  });

  it("come with the first page after a restart, without an engine before, and one that doesn't load is shown so", async () => {
    await add(good);
    await add({ ...good, name: "Broken" });
    const [one, two] = await extensionList();
    await switchExtension(s, one.id, false);
    told = [];
    engine = openEngine(hears);
    setWebOrders(engine.ordered, engine);
    setExtensionHome({ has: ENGINE_HAS, begin: (_s, all) => web.begin(all), failed: engine.unloaded, removed: engine.forget });
    bad = { Broken: "version" };
    await loadExtensions(s);
    expect(told).toEqual([]);
    await page("https://shop.test/");
    expect(folders()).toEqual([path.join(copies, two.id)]);
    expect((await extensionList()).map((e) => [e.on, e.failed])).toEqual([[false, false], [true, true]]);
  });

  it("come with the sum of the files that were said yes to, sealed, and one whose files changed is shown so", async () => {
    // The same files are in app/browser/src/extensions.rs.
    const dir = mkdtempSync(path.join(data, "sum-"));
    mkdirSync(path.join(dir, "a"));
    for (const [name, text] of [["manifest.json", "{}"], ["a/ü.js", "1"], ["a.js", "2"], [".DS_Store", "x"]]) writeFileSync(path.join(dir, name), text);
    expect(await sumOf(dir)).toBe("828352dc1081066610d3b8cf74ea6b82fff91ab14581b2ecd1a82ef903561c35");

    await page("https://shop.test/");
    await add(good);
    const [{ id }] = await extensionList();
    const own = path.join(copies, id);
    const sum = await sumOf(own);
    expect(starts().at(-1)!.start.extensions).toEqual([{ folder: own, sum }]);
    expect(readFileSync(path.join(copies, "approved"), "utf8")).not.toContain(sum);
    // Somebody changes the copy, and the engine says so.
    writeFileSync(path.join(own, "new.js"), "");
    bad = { Reader: "changed" };
    engine.said({ kind: "web", run: runs, ended: true });
    await loadExtensions(s);
    expect(extensionSum(own)).toBe(sum);
    await page("https://shop.test/");
    expect(starts().at(-1)!.start.extensions).toEqual([{ folder: own, sum }]);
    expect(await extensionList()).toMatchObject([{ id, on: true, failed: true, changed: true }]);
    await switchExtension(s, id, false);
    await switchExtension(s, id, true);
    expect(await extensionList()).toMatchObject([{ id, on: true, failed: true, changed: true }]);
    // Without what was sealed nothing is known of it.
    rmSync(path.join(copies, "approved"));
    await loadExtensions(s);
    expect(extensionSum(own)).toBe("");
  });

  it("are named as a reason when the engine ends, and say what was stopped", async () => {
    const wc = await page("https://shop.test/");
    await add(good);
    const lines: string[] = [];
    wc.on("console-message", (e: { message: string }) => lines.push(e.message));
    const failed = vi.fn();
    wc.on("did-fail-load", (_e: unknown, _code: number, words: string) => failed(words));
    engine.said({ kind: "web", run: runs, page: 0, said: { said: "extension-stopped", why: "memory" } });
    expect(lines.join()).toContain("it took too much memory");
    // Chromium was first with one that got little of the processor.
    engine.said({ kind: "web", run: runs, page: 0, said: { said: "extension-stopped", why: "silent" } });
    expect(lines.join()).toContain("it was busy and no longer answered");
    engine.said({ kind: "web", run: runs, ended: true });
    expect(failed).toHaveBeenCalledWith(expect.stringContaining("An extension may be the reason"));
  });

  it("in the Electron app load only with the files that were said yes to, where one from before is taken as it is, once", async () => {
    await add(good);
    const [{ id }] = await extensionList();
    const own = path.join(copies, id);
    const load = vi.fn(async (dir: string) => ({ id: path.basename(dir) }));
    const electron = { extensions: { loadExtension: load, removeExtension: vi.fn() } } as unknown as Session;
    setExtensionHome({ has: ENGINE_HAS });
    rmSync(path.join(copies, "approved"));
    await loadExtensions(electron);
    expect(load).toHaveBeenCalledOnce();
    writeFileSync(path.join(own, "new.js"), "");
    await loadExtensions(electron);
    expect(load).toHaveBeenCalledOnce();
    expect(await extensionList()).toMatchObject([{ failed: true, changed: true }]);
    rmSync(path.join(own, "new.js"));
    await switchExtension(electron, id, false);
    await switchExtension(electron, id, true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(await extensionList()).toMatchObject([{ failed: false, changed: false }]);
    setExtensionHome({ has: ENGINE_HAS, begin: (_s, all) => web.begin(all), failed: engine.unloaded, removed: engine.forget });
  });
});
