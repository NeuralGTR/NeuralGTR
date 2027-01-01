/** What a model read of the app's instructions, kept on disk: through the gateway, with a real process as the engine. */

import { mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { FROM_API, sweepKept } from "./local-kept";
import { LocalRunner } from "./local-runner";

const ENGINE = path.join(import.meta.dirname, "test", "fake-engine.mjs");
let dir: string;
let port = 0;
let runner: LocalRunner;

beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-kept-"))));
afterEach(() => {
  runner.close();
  rmSync(dir, { recursive: true, force: true });
});

async function start(engine = "one"): Promise<void> {
  runner?.close();
  runner = new LocalRunner({
    launch: async () => ({ file: process.execPath, args: (p) => [ENGINE, String((port = p)), "", dir], env: {}, need: 1, budget: 9, kept: { dir, engine } }),
    models: () => ["a", "mine"].map((id) => ({ id, context: 4096 })),
    kind: () => ({ engine: "llama", jobs: ["chat"] }),
    custom: (id) => (id === "mine" ? { runs: "a", apply: (_p, b) => b } : null),
    idleMs: () => 0,
    changed: () => undefined,
    words: { busy: () => "", stopped: (log) => log, slow: () => "", unknown: () => "", cannot: () => "" },
  });
  await runner.listen();
}
const ask = (text: string, more: object = {}, headers: Record<string, string> = {}) =>
  fetch(`${runner.gateway!.url}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${runner.gateway!.key}`, ...headers },
    body: JSON.stringify({ model: "a", messages: [{ role: "system", content: text }], stream: true, ...more }),
  }).then((r) => r.text());
const KEEP = { keep_read: true };
const did = () => fetch(`http://127.0.0.1:${port}/did`, { method: "POST", body: "{}" }).then((r) => r.json());
const kept = () => readdirSync(dir).filter((f) => !f.endsWith(".more"));
const words = () => kept().map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8"))[0].content);

it("keeps what was read, and takes it back when the model is loaded again", async () => {
  await start();
  await ask("ours", KEEP);
  expect([await did(), words()]).toEqual([["read ours", "save"], ["ours"]]);
  await start();
  expect(await ask("ours", KEEP)).toContain("[DONE]");
  expect(await did()).toEqual(["restore", "read ours"]);
});

it("keeps nothing of a message that comes at the same time", async () => {
  await start();
  const ours = ask("ours", KEEP);
  await new Promise((r) => setTimeout(r, 250));
  await Promise.all([ours, ask("private one"), ask("private two")]);
  expect(words()).toEqual(["ours"]);
  expect((await did()).slice(0, 2)).toEqual(["read ours", "save"]);
});

it("keeps nothing that isn't marked, that a custom model adds to, or that another program asked for", async () => {
  await start();
  await ask("private");
  await ask("ours", { ...KEEP, model: "mine" });
  await ask("theirs", KEEP, { [FROM_API]: "1" });
  await ask("no", { keep_read: "yes" });
  expect([kept(), await did()]).toEqual([[], ["read private", "read ours", "read theirs", "read no"]]);
});

it("reads again what is damaged, and after a change of the words or the engine, and leaves one for each model", async () => {
  await start();
  await ask("ours", KEEP);
  writeFileSync(path.join(dir, kept()[0]), "damaged");
  await start();
  await ask("ours", KEEP);
  expect(await did()).toEqual(["restore", "read ours", "save"]);
  await ask("ours, newer", KEEP);
  expect(words()).toEqual(["ours, newer"]);
  expect(readdirSync(dir)).toHaveLength(2);
  await start("another engine");
  await ask("ours, newer", KEEP);
  expect(await did()).toEqual(["read ours, newer", "save"]);
});

it("goes on when the page leaves while it is read", async () => {
  await start();
  await ask("first");
  const gone = new AbortController();
  const left = fetch(`${runner.gateway!.url}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${runner.gateway!.key}` },
    body: JSON.stringify({ model: "a", messages: [{ role: "system", content: "ours" }], ...KEEP }),
    signal: gone.signal,
  }).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 20));
  gone.abort();
  await left;
  expect(await ask("next")).toContain("[DONE]");
  expect(kept()).toEqual([]);
});

it("drops what nobody used for a month", () => {
  for (const [name, days] of [["old", 31], ["new", 29]] as const) {
    writeFileSync(path.join(dir, name), "");
    const then = new Date(Date.now() - days * 86_400_000);
    utimesSync(path.join(dir, name), then, then);
  }
  sweepKept(dir);
  expect(readdirSync(dir)).toEqual(["new"]);
});
