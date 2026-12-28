/** Python in chats of the native app (docs/product/desktop-core.md#python). The page itself runs here, with a stand-in for the web view and the worker. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PYODIDE_URL } from "@/lib/chat/python-runner";

import { openPython, pythonPage } from "./python";

let told: { id: number; code?: string; stop?: true }[] = [];
let able: boolean[] = [];
let python: ReturnType<typeof openPython>;

beforeEach(() => {
  [told, able] = [[], []];
  python = openPython((channel, d) => channel === "app:python" && told.push(d as never), (is) => able.push(is));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reaches Pyodide's folder and nothing else", () => {
  const page = pythonPage();
  const policy = Object.fromEntries((/Content-Security-Policy" content="([^"]+)"/.exec(page)?.[1] ?? "").split("; ").map((p) => [p.split(" ")[0], p.split(" ").slice(1).join(" ")]));
  const nonce = /<script nonce="([^"]+)">/.exec(page)?.[1];
  expect(PYODIDE_URL).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/$/);
  expect(policy).toEqual({
    "default-src": "'none'",
    "script-src": `'nonce-${nonce}' ${PYODIDE_URL} 'unsafe-eval' 'wasm-unsafe-eval'`,
    "worker-src": "blob:",
    "connect-src": PYODIDE_URL,
    "frame-src": "'none'",
    "base-uri": "'none'",
    "form-action": "'none'",
  });
  expect(pythonPage()).not.toContain(nonce);
  expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf("<script"));
  expect(page.match(/<\/script/g)).toHaveLength(1);
});

it("has another kind of worker in the browser engine, and no other then", () => {
  const { page } = python.calls["app:python"]({ able: true, engine: true }) as { page: string };
  expect(page).toContain("; worker-src data:; ");
  expect(page.replace(/nonce[-=]"?[^"' ]+/g, "")).toBe(pythonPage(true).replace(/nonce[-=]"?[^"' ]+/g, ""));
  const urls: string[] = [];
  vi.stubGlobal("window", { ipc: { postMessage: () => {} } });
  let hear: (e: unknown) => void = () => {};
  vi.stubGlobal("addEventListener", (_: string, fn: typeof hear) => (hear = fn));
  vi.stubGlobal("Worker", class {
    constructor(url: string) { urls.push(url); }
    addEventListener() {}
    postMessage() {}
  });
  new Function(/<script[^>]*>(.*)<\/script>/s.exec(page)![1])();
  hear({ detail: JSON.stringify({ id: 1, code: "1" }) });
  expect(urls).toEqual([expect.stringMatching(/^data:text\/javascript,/)]);
  expect(decodeURIComponent(urls[0])).toContain(PYODIDE_URL);
});

it("runs the code it is told in a worker, gives back what it printed, and stops it when told", async () => {
  const workers: { said: { id: number; code: string }[]; ended: boolean; on: Record<string, (e: unknown) => void> }[] = [];
  const said: Record<string, unknown>[] = [];
  let hear: (e: unknown) => void = () => {};
  vi.stubGlobal("window", { ipc: { postMessage: (s: string) => said.push(JSON.parse(s)) } });
  vi.stubGlobal("addEventListener", (_: string, fn: typeof hear) => (hear = fn));
  vi.stubGlobal("Worker", class {
    me = { said: [] as { id: number; code: string }[], ended: false, on: {} as Record<string, (e: unknown) => void> };
    constructor() { workers.push(this.me); }
    addEventListener(name: string, fn: (e: unknown) => void) { this.me.on[name] = fn; }
    removeEventListener() {}
    postMessage(m: { id: number; code: string }) { this.me.said.push(m); }
    terminate() { this.me.ended = true; }
  });
  // As the web view runs it: from its text alone.
  new Function(/<script[^>]*>(.*)<\/script>/s.exec(pythonPage())![1])();
  expect(said).toEqual([{ ready: true }]);
  hear({ detail: JSON.stringify({ id: 7, code: "print(1)" }) });
  expect(workers[0].said).toEqual([{ id: 1, code: "print(1)" }]);
  workers[0].on.message({ data: { id: 1, ok: true, output: "1\n" } });
  await vi.waitFor(() => expect(said.at(-1)).toEqual({ id: 7, ok: true, unavailable: false, output: "1" }));
  hear({ detail: JSON.stringify({ id: 8, code: "while True: pass" }) });
  hear({ detail: JSON.stringify({ id: 8, stop: true }) });
  await vi.waitFor(() => expect(said.at(-1)).toMatchObject({ id: 8, ok: false, output: "Stopped." }));
  expect(workers[0].ended).toBe(true);
});

it("runs nothing until the window says it can, and tells the chats when that changes", async () => {
  expect(await python.run({ id: 1, code: "1" })).toMatchObject({ ok: false, unavailable: true });
  expect(python.calls["app:python"]({ able: true })).toEqual({ page: expect.stringContaining("Content-Security-Policy") });
  const run = python.run({ id: 1, code: "print(2)" });
  expect(told).toEqual([{ id: 1, code: "print(2)" }]);
  python.calls["app:python-done"]({ id: 1, ok: true, output: "2", more: "no" });
  expect(await run).toEqual({ ok: true, output: "2" });
  expect(python.calls["app:python"]({ able: false })).toBeNull();
  expect([able, python.able()]).toEqual([[true, false], false]);
});

it("ends a run that is stopped, that never answers, or whose page is gone", async () => {
  vi.useFakeTimers();
  python.calls["app:python"]({ able: true });
  const stopped = python.run({ id: 4, code: "a" });
  python.stop({ id: 4 });
  python.stop({ id: 99 });
  expect(await stopped).toEqual({ ok: false, output: "Stopped." });
  expect(told.at(-1)).toEqual({ id: 1, stop: true });
  // Its late answer is nobody's.
  python.calls["app:python-done"]({ id: 1, ok: true, output: "late" });
  // The chats' thread started again, and counts from one again.
  const [silent, gone] = [python.run({ id: 4, code: "b" }), python.run({ id: 5, code: "c" })];
  python.calls["app:python"]({ able: true });
  expect([await silent, await gone]).toEqual(Array(2).fill(expect.objectContaining({ ok: false, unavailable: true })));
  const never = python.run({ id: 6, code: "d" });
  await vi.advanceTimersByTimeAsync(100_000);
  expect(await never).toMatchObject({ ok: false });
});
