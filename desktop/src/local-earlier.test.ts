/** Two apps, each with its own data folder and the real code for local models, that have the same files. */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type * as Fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linesFrom } from "./handover/format";
import { filesData } from "./handover/files-data";
import { mergeStaged } from "./handover/merge";
import { stage } from "./handover/staging";
import { createLocalCore, type LocalModel } from "./local-core";
import { linkFile } from "./local-earlier";
import { ggufFile } from "./test/gguf-file";

/** What happens between looking at a file and giving it its other name. */
const between = vi.hoisted(() => ({ now: null as (() => void) | null }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof Fs>();
  const link: typeof fs.linkSync = (from, to) => {
    between.now?.();
    fs.linkSync(from, to);
  };
  return { ...fs, linkSync: link, default: { ...fs, linkSync: link } };
});

const win = process.platform === "win32";
let base: string, theirs: string, ours: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-earlier-"));
  [theirs, ours] = ["electron", "native"].map((n) => path.join(base, n));
  for (const d of [path.join(theirs, "models"), path.join(theirs, "adapters"), ours]) mkdirSync(d, { recursive: true });
  // Where Ollama's and LM Studio's folders are looked for.
  for (const home of ["HOME", "USERPROFILE"]) vi.stubEnv(home, path.join(base, "home"));
  vi.stubEnv("OLLAMA_MODELS", undefined);
  between.now = null;
});
const running: ChildProcess[] = [];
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

const core = (data: string, earlier: string | null = null) =>
  createLocalCore({ dataDir: () => data, earlier: () => earlier, locale: "en", llamaServer: () => null, engines: null, mlx: { available: () => true, python: () => null, outdated: () => false, install: async () => undefined, remove: async () => undefined }, changed: () => undefined, progress: () => undefined, askTooBig: async () => true });
const model = (arch = "llama", more: Record<string, string | number> = {}) => ggufFile({ "general.architecture": arch, "llama.context_length": 8192, ...more }, { "blk.0.attn_k.weight": [64, 16] });
const inTheirs = (name: string) => path.join(theirs, "models", name);
const put = (file: string, bytes: Buffer | string = model()) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
};
const entry = (id: string, more: object = {}) => ({ id, name: id, path: inTheirs(`${id}.gguf`), size: 1, managed: true, ...more });
const list = (models: unknown, own?: unknown) => {
  writeFileSync(path.join(theirs, "local-models.json"), typeof models === "string" ? models : JSON.stringify(models));
  if (own) writeFileSync(path.join(theirs, "local-custom.json"), JSON.stringify(own));
};
/** The whole move, with what the other app sends. */
async function move(from: string | null = theirs) {
  await stage(ours, linesFrom(await filesData(theirs)), () => undefined, { models: true });
  return (await mergeStaged(ours, from))!;
}
const here = () => core(ours).load();
const read = <T>(name: string) => JSON.parse(readFileSync(path.join(ours, name), "utf8")) as T;
const sameFile = (a: string, b: string) => statSync(a).ino === statSync(b).ino && statSync(a).dev === statSync(b).dev;

describe("the whole move", () => {
  it("gives this app the same files under names of its own, with what belongs to them", async () => {
    put(inTheirs("one.gguf"));
    put(inTheirs("org--One.mmproj-F16.gguf"), model("clip"));
    put(inTheirs("big-00001-of-00002.gguf"));
    put(inTheirs("big-00002-of-00002.gguf"), "the rest");
    const folder = inTheirs("org--Apple.mlx");
    put(path.join(folder, "config.json"), JSON.stringify({ model_type: "llama", num_hidden_layers: 1 }));
    put(path.join(folder, "model.safetensors"), "weights");
    list([
      entry("one", { repo: "org/One", quant: "Q4_K_M", encoder: { path: inTheirs("org--One.mmproj-F16.gguf"), size: 1 }, blind: true, slow: true, tried: true, speed: { read: 1, write: 1, at: "x" } }),
      entry("big", { path: inTheirs("big-00001-of-00002.gguf") }),
      entry("apple", { path: folder, engine: "mlx" }),
    ]);
    const result = await move();
    expect(result.added).toEqual([{ kind: "models", count: 3 }]);
    expect(result.again).toEqual([{ what: "mlx", name: "" }]);

    const mine = (n: string) => path.join(ours, "models", n);
    const size = (n: string) => statSync(mine(n)).size;
    expect(here()).toEqual([
      // Without the other app's measurements and the yes to a model that is too big.
      { id: "one", name: "one", path: mine("one.gguf"), size: size("one.gguf"), managed: true, repo: "org/One", quant: "Q4_K_M", slow: true, blind: true, encoder: { path: mine("org--One.mmproj-F16.gguf"), size: size("org--One.mmproj-F16.gguf") } },
      { id: "big", name: "big", path: mine("big-00001-of-00002.gguf"), size: size("big-00001-of-00002.gguf") + 8, managed: true },
      { id: "apple", name: "apple", path: mine("org--Apple.mlx"), size: statSync(path.join(folder, "config.json")).size + 7, managed: true, engine: "mlx" },
    ]);
    for (const n of ["one.gguf", "org--One.mmproj-F16.gguf", "big-00002-of-00002.gguf", path.join("org--Apple.mlx", "model.safetensors")]) expect(sameFile(mine(n), inTheirs(n)), n).toBe(true);
    expect(readdirSync(path.join(ours, "models")).filter((n) => n.startsWith("."))).toEqual([]);

    // A second time there is nothing new, also when one was deleted here.
    await core(ours).remove("one");
    const second = await move();
    expect([second.added, second.already, second.again]).toEqual([[], [{ kind: "models", count: 3 }], []]);
    expect(here().map((m) => m.id)).toEqual(["big", "apple"]);
  });

  it("brings the user's own models with their base and adapter, as text that switches nothing on", async () => {
    put(inTheirs("one.gguf"));
    const lora = put(path.join(theirs, "adapters", "a.gguf"), model("llama", { "general.type": "adapter", "adapter.type": "lora" }));
    const own = (id: string, more: object = {}) => ({ id, name: id, base: "one", system: "Answer in rhyme", options: { temperature: 0.5 }, scale: 1, ...more });
    list([entry("one")], [own("poet", { tools: ["run"], command: "rm" }), own("tuned", { adapter: { path: lora, size: 1, name: "mine.gguf" } }), own("lost", { base: "gone" }), own("outside", { adapter: { path: path.join(theirs, "models", "one.gguf"), size: 1, name: "x" } }), own("odd", { options: { temperature: 99 } })]);
    // An id that is taken here.
    writeFileSync(path.join(ours, "local-models.json"), JSON.stringify([{ id: "one", name: "Mine", path: put(path.join(base, "mine.gguf"), model("qwen")), size: 1, managed: false }]));
    const result = await move();
    expect(result.added).toEqual([{ kind: "models", count: 3 }]);
    expect(result.again.map((a) => `${a.what} ${a.name}`)).toEqual(["own lost", "own outside", "own odd"]);
    const mine = read<{ adapter?: { path: string } }[]>("local-custom.json");
    expect(mine[0]).toEqual({ id: "poet", name: "poet", base: "one-2", system: "Answer in rhyme", options: { temperature: 0.5 }, scale: 1 });
    expect(path.dirname(mine[1].adapter!.path)).toBe(path.join(ours, "adapters"));
    expect(sameFile(mine[1].adapter!.path, lora)).toBe(true);
    expect(here().map((m) => [m.id, m.name])).toEqual([["one", "Mine"], ["one-2", "one"], ["poet", "poet"], ["tuned", "tuned"]]);
  });

  it("uses a file that isn't in the other app's own folder where it is, and never deletes it", async () => {
    const file = put(path.join(base, "disk", "own.gguf"));
    list([entry("own", { path: file }), entry("gone", { path: path.join(base, "disk", "gone.gguf") })]);
    const result = await move();
    expect(result.again).toEqual([{ what: "model", name: "gone" }]);
    expect(here()).toMatchObject([{ id: "own", path: file, managed: false }]);
    await core(ours).remove("own");
    expect(existsSync(file)).toBe(true);
  });

  it("never replaces a file that is here", async () => {
    put(inTheirs("one.gguf"));
    const mine = put(path.join(ours, "models", "one.gguf"), "something else");
    list([entry("one")]);
    await move();
    expect(readFileSync(mine, "utf8")).toBe("something else");
    expect(here()[0].path).toBe(path.join(ours, "models", "one-2.gguf"));
  });

  it("goes on from what an interruption left", async () => {
    put(inTheirs("one.gguf"));
    list([entry("one")]);
    mkdirSync(path.join(ours, "models"));
    linkSync(inTheirs("one.gguf"), path.join(ours, "models", "one.gguf"));
    expect((await move()).added).toEqual([{ kind: "models", count: 1 }]);
    expect(readdirSync(path.join(ours, "models"))).toEqual(["one.gguf"]);
  });

  it("names those that can't come, and takes none that isn't a model", async () => {
    put(inTheirs("text.gguf"), "not a model");
    put(inTheirs("half-00001-of-00002.gguf"));
    put(path.join(base, "secret.gguf"));
    list([entry("text"), entry("half", { path: inTheirs("half-00001-of-00002.gguf") }), entry("up", { path: `${path.join(theirs, "models")}${path.sep}..${path.sep}up.gguf` }), entry("net", { path: "\\\\server\\share\\x.gguf" }), entry("../id"), { id: 5 }, null]);
    const { added, again } = await move();
    expect(added).toEqual([]);
    expect(again.map((a) => a.name)).toEqual(["text", "half", "up", "net"]);
    expect(readdirSync(path.join(ours, "models"))).toEqual([]);
  });

  it.skipIf(win)("follows no link", async () => {
    const secret = put(path.join(base, "secret.gguf"));
    symlinkSync(secret, inTheirs("led.gguf"));
    list([entry("led")]);
    expect((await move()).again).toEqual([{ what: "model", name: "led" }]);
    expect(here()).toEqual([]);

    // Nor when the whole folder is one.
    renameSync(path.join(theirs, "models"), path.join(base, "elsewhere"));
    symlinkSync(path.join(base, "elsewhere"), path.join(theirs, "models"));
    put(path.join(base, "elsewhere", "real.gguf"));
    list([entry("real")]);
    expect((await move()).again).toEqual([{ what: "model", name: "real" }]);
  });

  it.each([["isn't JSON", "{"], ["isn't a list", "{}"], ["is much too large", ""]])("goes on without models when their list %s", async (_, text) => {
    put(inTheirs("one.gguf"));
    list(text || `${JSON.stringify([entry("one")])}${" ".repeat(17 * 1024 * 1024)}`);
    expect(await move()).toMatchObject({ added: [], again: [] });
  });

  it("has the names from the other app where its folder isn't seen", async () => {
    put(inTheirs("one.gguf"));
    list([entry("one")], [{ id: "poet", name: "Poet", base: "one", system: "", options: {}, scale: 1 }]);
    expect((await move(null)).again).toEqual([{ what: "model", name: "one" }, { what: "own", name: "Poet" }]);
  });

  it("brings how models are run, but not where they are kept or what is remembered of conversations", async () => {
    put(inTheirs("one.gguf"));
    list([entry("one")]);
    writeFileSync(path.join(theirs, "local-settings.json"), JSON.stringify({ idleMinutes: 5, context: 12_345, loadIn: "code", folder: path.join(base, "disk"), folders: [path.join(base, "disk")], cacheGb: 20, listenWith: "one", speakWith: "gone" }));
    await move();
    expect(read("local-settings.json")).toEqual({ idleMinutes: 5, loadWhen: "open", loadIn: "code", context: 0, speakWith: null, speakVoice: null, listenWith: "one" });
    writeFileSync(path.join(ours, "local-settings.json"), JSON.stringify({ idleMinutes: 60 }));
    await move();
    expect(read("local-settings.json")).toEqual({ idleMinutes: 60 });
  });
});

it("leaves nothing under the new name when the old one leads elsewhere by then", () => {
  const from = put(path.join(base, "a.gguf"));
  const other = put(path.join(base, "b.gguf"), "another file");
  const to = path.join(base, "new.gguf");
  between.now = () => {
    // It makes a link itself.
    between.now = null;
    rmSync(from);
    linkSync(other, from);
  };
  expect(linkFile(from, to)).toBe(false);
  expect(existsSync(to)).toBe(false);
  expect(readFileSync(other, "utf8")).toBe("another file");
});

describe("Settings, On this computer", () => {
  it("lists what the other app downloaded and takes one at a time, until it is here", async () => {
    put(inTheirs("one.gguf"));
    put(inTheirs("two.gguf"), model("qwen"));
    list([entry("one"), entry("two"), entry("gone")]);
    const app = core(ours, theirs);
    const { found } = await app.status();
    expect(found.map((f) => [f.name, f.app])).toEqual([["one", "NeuralGTR (earlier version)"], ["two", "NeuralGTR (earlier version)"]]);
    expect(JSON.stringify(found)).not.toContain(base);
    expect(app.useFound(found[0].id)).toBe("one");
    const after = await app.status();
    expect(after.found.map((f) => f.name)).toEqual(["two"]);
    expect(after.models).toMatchObject([{ id: "one", managed: true, shared: true }]);
    // A press on it again, from a window that is behind.
    expect(() => app.useFound(found[0].id)).toThrow();
    // Deleted there, it is this app's alone.
    await core(theirs).remove("one");
    expect((await app.status()).models[0].shared).toBeUndefined();
  });
});

describe("a file that both apps have", () => {
  const both = async () => {
    put(inTheirs("one.gguf"));
    list([entry("one")]);
    await move();
    return { file: { theirs: inTheirs("one.gguf"), ours: path.join(ours, "models", "one.gguf") }, bytes: model() };
  };
  /** Another program that has the file open. On Windows it allows nobody to delete the file under that name meanwhile. */
  async function open(file: string): Promise<void> {
    const p = win
      ? spawn("powershell.exe", ["-NoProfile", "-Command", `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('open'); Start-Sleep 60`])
      : spawn(process.execPath, ["-e", "require('fs').openSync(process.argv[1]); console.log('open'); setTimeout(() => {}, 60000)", file]);
    running.push(p);
    await new Promise<void>((resolve, reject) => {
      p.stdout!.once("data", () => resolve());
      p.once("exit", () => reject(new Error("It ended.")));
    });
  }

  it.each([["the other app", "theirs"], ["this app", "ours"]] as const)("stays whole when %s deletes it", async (_, who) => {
    const { file, bytes } = await both();
    await core(who === "ours" ? ours : theirs).remove("one");
    expect(existsSync(file[who])).toBe(false);
    expect(readFileSync(file[who === "ours" ? "theirs" : "ours"])).toEqual(bytes);
  });

  it("stays whole when one app deletes it while the other's engine has it open", async () => {
    const { file, bytes } = await both();
    await open(file.theirs);
    const refused = await core(ours).remove("one").then(() => null, (e: Error) => e.message);
    // Windows may refuse to delete the file's other name too. Then the user is told where it runs, and the model stays in the list.
    if (refused !== null) expect([win, refused]).toEqual([true, expect.stringContaining("Stop it there")]);
    expect(existsSync(file.ours)).toBe(refused !== null);
    expect(here().map((m) => m.id)).toEqual(refused === null ? [] : ["one"]);
    expect(readFileSync(file.theirs)).toEqual(bytes);
  }, 30_000);

  it.each([[false], [true]])("isn't written to by a new download of the same name (open in the other app: %s)", async (isOpen) => {
    const { file, bytes } = await both();
    if (isOpen) await open(file.theirs);
    const newer = model("qwen");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => new Response(init?.method === "HEAD" ? null : new Uint8Array(newer), { headers: { "content-length": String(newer.length) } })));
    const app = core(ours);
    // Its list is gone, so it downloads what it has a file for already; then with the file gone, a new one.
    rmSync(path.join(ours, "local-models.json"));
    const url = "https://huggingface.co/org/One/resolve/main/one.gguf";
    await app.startDownload({ url });
    expect(readFileSync(file.theirs)).toEqual(bytes);
    if (win && isOpen) return;
    rmSync(file.ours);
    rmSync(path.join(ours, "local-models.json"));
    expect(await app.startDownload({ url })).toBe("one");
    expect(readFileSync(file.ours)).toEqual(newer);
    expect(readFileSync(file.theirs)).toEqual(bytes);
  }, 30_000);

  it("isn't changed by anything a model's switches do", async () => {
    const { file, bytes } = await both();
    const app = core(ours);
    await app.setFast("one", false);
    await app.setImages("one", false);
    const before = statSync(file.theirs);
    await app.status();
    expect([readFileSync(file.theirs), statSync(file.theirs).mtimeMs, statSync(file.theirs).mode]).toEqual([bytes, before.mtimeMs, before.mode]);
    expect(here() as LocalModel[]).toMatchObject([{ slow: true, blind: true }]);
  });
});
