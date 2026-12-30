/** What the app keeps by its full path, after the data folder of 0.7.0 got its new name (docs/product/desktop-core.md#its-name). */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import pin from "../mlx-engine.json";
import { app } from "./app-host/system";
import { createLocalCore } from "./local-core";
import { mlxPython } from "./local-mlx";
import { ggufFile } from "./test/gguf-file";

const model = ggufFile({ "general.architecture": "llama", "llama.context_length": 8192 }, { "blk.0.attn_k.weight": [64, 16] });
let base: string, before: string, now: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-moved-")));
  [before, now] = ["NeuralGTR Native", "NeuralGTR Desktop"].map((n) => path.join(base, n));
  mkdirSync(path.join(before, "models"), { recursive: true });
  for (const home of ["HOME", "USERPROFILE"]) vi.stubEnv(home, path.join(base, "home"));
  vi.stubEnv("OLLAMA_MODELS", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(base, { recursive: true, force: true });
});
const core = () =>
  createLocalCore({ dataDir: () => now, locale: "en", llamaServer: () => null, engines: null, mlx: null, changed: () => undefined, progress: () => undefined, askTooBig: async () => true });
const keep = (name: string, what: unknown) => writeFileSync(path.join(before, name), JSON.stringify(what));

it("still has its downloaded models, and deletes their files as its own", async () => {
  const elsewhere = path.join(base, "disk", "NeuralGTR Native", "two.gguf");
  mkdirSync(path.dirname(elsewhere), { recursive: true });
  const file = path.join(before, "models", "one.gguf");
  for (const f of [file, elsewhere]) writeFileSync(f, model);
  keep("local-models.json", [
    { id: "one", name: "one", path: file, size: model.length, managed: true },
    { id: "two", name: "two", path: elsewhere, size: model.length, managed: false },
    { id: "gone", name: "gone", path: path.join(before, "models", "gone.gguf"), size: 1, managed: true },
  ]);
  keep("local-settings.json", { folder: path.join(before, "models"), folders: [path.join(before, "models")] });
  renameSync(before, now);

  expect((await core().status()).models.map((m) => m.id)).toEqual(["one", "two"]);
  expect(core().modelsDir()).toBe(path.join(now, "models"));
  await core().remove("one");
  expect(existsSync(path.join(now, "models", "one.gguf"))).toBe(false);
  expect(existsSync(elsewhere)).toBe(true);
  expect(existsSync(before)).toBe(false);
});

it.skipIf(process.platform === "win32")("still has the MLX engine, whose environment names its folder", () => {
  // Only a Mac with Apple silicon has it; the files are the same anywhere.
  vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
  vi.spyOn(process, "arch", "get").mockReturnValue("arm64");
  vi.spyOn(os, "release").mockReturnValue("25.0.0");
  vi.spyOn(app, "getPath").mockImplementation(() => now);
  const engine = path.join("mlx", createHash("sha256").update(JSON.stringify(pin)).digest("hex").slice(0, 16));
  const was = path.join(before, engine);
  mkdirSync(path.join(was, "python", "cpython-3.12.1", "bin"), { recursive: true });
  mkdirSync(path.join(was, "venv", "bin"), { recursive: true });
  writeFileSync(path.join(was, "python", "cpython-3.12.1", "bin", "python3.12"), "Python");
  // As uv makes them: one folder's name through another, and one program's.
  symlinkSync(path.join(was, "python", "cpython-3.12.1"), path.join(was, "python", "cpython-3.12"));
  symlinkSync(path.join(was, "python", "cpython-3.12", "bin", "python3.12"), path.join(was, "venv", "bin", "python"));
  symlinkSync("python", path.join(was, "venv", "bin", "python3"));
  writeFileSync(path.join(was, "venv", "pyvenv.cfg"), `home = ${path.join(was, "python", "cpython-3.12", "bin")}\nversion_info = 3.12.1\n`);
  writeFileSync(path.join(was, "installed"), "1");
  renameSync(before, now);

  const python = path.join(now, engine, "venv", "bin", "python");
  expect(mlxPython()).toBe(python);
  expect(readFileSync(python, "utf8")).toBe("Python");
  expect(readFileSync(path.join(path.dirname(python), "python3"), "utf8")).toBe("Python");
  expect(readFileSync(path.join(now, engine, "venv", "pyvenv.cfg"), "utf8")).toBe(`home = ${path.join(now, engine, "python", "cpython-3.12", "bin")}\nversion_info = 3.12.1\n`);
  // Without its Python it can only be installed again.
  rmSync(path.join(now, engine, "python"), { recursive: true });
  expect(mlxPython()).toBeNull();
});
