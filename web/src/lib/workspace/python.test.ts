import { afterEach, expect, it, vi } from "vitest";

import { PYTHON, pythonRuns, runPython, setPythonPlace } from "@/lib/chat/python-runner";

import { windowPython } from "./python";

const calls: [string, unknown][] = [];
const heard = new Map<string, (d: unknown) => void>();
function bridge(answer: (channel: string) => unknown) {
  calls.length = 0;
  const call = async (channel: string, arg: unknown) => {
    calls.push([channel, arg]);
    return Promise.resolve(answer(channel)).then((value) => ({ ok: true, value }), (e: Error) => ({ ok: false, error: e.message }));
  };
  vi.stubGlobal("window", { neuralgtrDesktop: { call, on: (channel: string, fn: (d: unknown) => void) => (heard.set(channel, fn), () => {}) } });
}
afterEach(() => {
  setPythonPlace(null);
  vi.unstubAllGlobals();
});

it("is offered only while the window can run it", async () => {
  bridge(() => false);
  expect(pythonRuns()).toBe(false);
  setPythonPlace(windowPython());
  await vi.waitFor(() => expect(calls).toEqual([["python:able", undefined]]));
  expect(pythonRuns()).toBe(false);
  heard.get("python:able")!(true);
  expect(pythonRuns()).toBe(true);
  heard.get("python:able")!("yes");
  expect(pythonRuns()).toBe(false);
});

it("gives back what the window printed, tells it to stop, and says why it couldn't", async () => {
  let done: (r: unknown) => void = () => {};
  bridge((channel) => (channel === "python:run" ? new Promise((r) => (done = r)) : true));
  setPythonPlace(windowPython());
  const stop = new AbortController();
  const run = runPython("print(1)", stop.signal);
  expect(calls.at(-1)).toEqual(["python:run", { id: 1, code: "print(1)" }]);
  stop.abort();
  expect(calls.at(-1)).toEqual(["python:stop", { id: 1 }]);
  done({ ok: false, output: "Stopped." });
  expect(await run).toEqual({ ok: false, output: "Stopped." });
  bridge(() => Promise.reject(new Error("The app is closing.")));
  expect(await runPython("1")).toEqual({ ok: false, unavailable: true, output: "The app is closing." });
});

it("gives the code a refused request as an error with a stack, which WebKit's own hasn't", async () => {
  const self = { fetch: () => Promise.reject(Object.assign(new TypeError("Load failed"), { stack: undefined })) } as { fetch: (url: string) => Promise<unknown> };
  new Function("self", PYTHON[0])(self);
  await expect(self.fetch("https://example.test/")).rejects.toMatchObject({ message: "Load failed", stack: expect.stringContaining("Load failed") });
});
