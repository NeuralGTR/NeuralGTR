/** Model files that 0.7.0 took over from the app before it: each app has the same file under a name of its own (local-core.ts, sharedFile). */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createLocalCore } from "./local-core";
import { ggufFile } from "./test/gguf-file";

const bytes = ggufFile({ "general.architecture": "llama", "llama.context_length": 8192 }, { "blk.0.attn_k.weight": [64, 16] });
const win = process.platform === "win32";
let base: string, ours: string, file: { ours: string; theirs: string };
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-shared-"));
  ours = path.join(base, "ours");
  file = { ours: path.join(ours, "models", "one.gguf"), theirs: path.join(base, "theirs", "one.gguf") };
  for (const f of [file.ours, file.theirs]) mkdirSync(path.dirname(f), { recursive: true });
  // Where Ollama's and LM Studio's folders are looked for.
  for (const home of ["HOME", "USERPROFILE"]) vi.stubEnv(home, path.join(base, "home"));
  vi.stubEnv("OLLAMA_MODELS", undefined);
  writeFileSync(file.theirs, bytes);
  linkSync(file.theirs, file.ours);
  writeFileSync(path.join(ours, "local-models.json"), JSON.stringify([{ id: "one", name: "one", path: file.ours, size: bytes.length, managed: true }]));
});
const running: ChildProcess[] = [];
/** Another program that has the other app's name of it open. On Windows it allows nobody to delete the file under that name meanwhile. */
async function open(): Promise<void> {
  const p = win
    ? spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${file.theirs}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('open'); Start-Sleep 60`])
    : spawn(process.execPath, ["-e", "require('fs').openSync(process.argv[1]); console.log('open'); setTimeout(() => {}, 60000)", file.theirs]);
  running.push(p);
  await new Promise<void>((resolve, reject) => {
    p.stdout!.once("data", () => resolve());
    p.once("exit", () => reject(new Error("It ended.")));
  });
}
afterEach(async () => {
  for (const p of running.splice(0)) {
    const gone = new Promise((r) => p.once("exit", r));
    p.kill();
    await gone;
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(base, { recursive: true, force: true });
});
const core = () =>
  createLocalCore({ dataDir: () => ours, locale: "en", llamaServer: () => null, engines: null, mlx: { available: () => true, python: () => null, outdated: () => false, install: async () => undefined, remove: async () => undefined }, changed: () => undefined, progress: () => undefined, askTooBig: async () => true });

it("says that deleting it here frees nothing, until the other app's is gone", async () => {
  expect((await core().status()).models).toMatchObject([{ id: "one", shared: true }]);
  rmSync(file.theirs);
  expect((await core().status()).models[0].shared).toBeUndefined();
});

it("leaves the other app's whole when it is deleted here", async () => {
  await core().remove("one");
  expect(existsSync(file.ours)).toBe(false);
  expect(readFileSync(file.theirs)).toEqual(bytes);
});

it("leaves it whole when it is deleted here while the other app's engine has it open", async () => {
  await open();
  const refused = await core().remove("one").then(() => null, (e: Error) => e.message);
  // Windows may refuse to delete the file's other name too. Then the user is told where it runs, and the model stays in the list.
  if (refused !== null) expect([win, refused]).toEqual([true, expect.stringContaining("Stop it there")]);
  expect(existsSync(file.ours)).toBe(refused !== null);
  expect(core().load().map((m) => m.id)).toEqual(refused === null ? [] : ["one"]);
  expect(readFileSync(file.theirs)).toEqual(bytes);
}, 30_000);

it.each([[false], [true]])("isn't written to by a new download of the same name (open in the other app: %s)", async (isOpen) => {
  if (isOpen) await open();
  const newer = ggufFile({ "general.architecture": "qwen", "llama.context_length": 8192 }, { "blk.0.attn_k.weight": [64, 16] });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => new Response(init?.method === "HEAD" ? null : new Uint8Array(newer), { headers: { "content-length": String(newer.length) } })));
  rmSync(path.join(ours, "local-models.json"));
  await core().startDownload({ url: "https://huggingface.co/org/One/resolve/main/one.gguf" });
  expect(readFileSync(file.theirs)).toEqual(bytes);
  if (win && isOpen) return;
  // With the file gone here, it is a new one.
  rmSync(file.ours);
  rmSync(path.join(ours, "local-models.json"));
  expect(await core().startDownload({ url: "https://huggingface.co/org/One/resolve/main/one.gguf" })).toBe("one");
  expect(readFileSync(file.ours)).toEqual(newer);
  expect(readFileSync(file.theirs)).toEqual(bytes);
}, 30_000);

it("isn't changed by anything a model's switches do", async () => {
  const app = core();
  const before = statSync(file.theirs);
  await app.setFast("one", false);
  await app.setImages("one", false);
  await app.status();
  expect([readFileSync(file.theirs), statSync(file.theirs).mtimeMs, statSync(file.theirs).mode]).toEqual([bytes, before.mtimeMs, before.mode]);
});
