/**
 * local-models.ts's IPC handlers, through the raw message the page sends and the real sender check (desktop/AGENTS.md#tests):
 * Hugging Face search, file lists and downloads, with `fetch` answering as Hugging Face does and `userData` in a
 * temporary folder. Only Electron is stood in for.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  sent: [] as { channel: string; data: unknown }[],
  /** The button the native "too big" question is answered with (0 Download Anyway, 1 Cancel), and what it was asked. */
  answer: 1,
  asked: [] as string[],
  /** The power blockers held now (keep-awake.ts), by id. */
  awake: new Map<number, string>(),
  nextBlocker: 1,
  /** What the native folder or file dialog picks; null is Cancel. */
  pick: null as string | null,
  opened: [] as string[],
}));

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => ipc.handlers.set(channel, fn) },
  app: { getPath: () => ipc.userData, getPreferredSystemLanguages: () => ["en-US"] },
  dialog: {
    showOpenDialog: async () => (ipc.pick ? { canceled: false, filePaths: [ipc.pick] } : { canceled: true, filePaths: [] }),
    showMessageBox: async (...args: unknown[]) => {
      ipc.asked.push((args.at(-1) as { message: string }).message);
      return { response: ipc.answer };
    },
  },
  // The keychain, as a reversible stand-in: what is written is never the plain settings.
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (v: string) => Buffer.from(v).reverse(),
    decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false }),
  },
  powerSaveBlocker: {
    start: (type: string) => (ipc.awake.set(ipc.nextBlocker, type), ipc.nextBlocker++),
    stop: (id: number) => void ipc.awake.delete(id),
  },
  Notification: { isSupported: () => false },
  shell: { openPath: async (p: string) => (ipc.opened.push(p), "") },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [{ webContents: { send: (channel: string, data: unknown) => ipc.sent.push({ channel, data }) } }],
  },
}));

import { localConnectionId } from "@/lib/models/local-label";
import { decodeDeviceConnections, encodeDeviceConnections } from "@/lib/models/providers";

import { ggufFile } from "./test/gguf-file";

const { installLocalModels, withGateway } = await import("./local-models");
const { startKeychain } = await import("./keychain");
const { APP_ORIGIN } = await import("./policy");

type Reply = { ok: true; value: unknown } | { ok: false; error: string };

async function invoke(channel: string, arg: unknown, url = `${APP_ORIGIN}/app`): Promise<Reply> {
  const fn = ipc.handlers.get(channel);
  if (!fn) throw new Error(`No handler for ${channel}`);
  return (await fn({ senderFrame: { url }, sender: {} }, arg)) as Reply;
}
const value = async <T>(r: Promise<Reply>): Promise<T> => {
  const got = await r;
  if (!got.ok) throw new Error(got.error);
  return got.value as T;
};

const REPO = "org/Tiny-GGUF";
const FILE = new Uint8Array(4096).fill(7);
const SEARCH = [
  { id: REPO, downloads: 5, likes: 1, gated: false, pipeline_tag: "text-generation", gguf: { total: 5e8 } },
  { id: "org/Whisper-GGUF", pipeline_tag: "automatic-speech-recognition" },
];
const TREE = [
  { type: "file", path: "Tiny-Q4_K_M.gguf", size: 130, lfs: { size: FILE.length } },
  { type: "file", path: "Tiny-Q8_0.gguf", size: 130, lfs: { size: FILE.length * 2 } },
  { type: "file", path: "README.md", size: 10 },
];

/** A model published only as Safetensors weights, to import. */
const ST = "org/Tiny-ST";
const ST_TREE = [
  { type: "file", path: "model.safetensors", size: 130, lfs: { size: 270e6 } },
  { type: "file", path: "config.json", size: 600 },
  { type: "file", path: "tokenizer.json", size: 2000 },
  { type: "file", path: "modeling_tiny.py", size: 900 },
];

/** What Hugging Face answers, by address; `hang` makes file downloads never finish (for cancel). */
const hf = { gated: false, hang: false, urls: [] as string[] };
function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  hf.urls.push(url);
  const json = (v: unknown) => Promise.resolve(new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }));
  if (url.startsWith("https://huggingface.co/api/models?")) return json(SEARCH);
  if (url.startsWith(`https://huggingface.co/api/models/${REPO}/tree/main`)) return json(TREE);
  if (url.startsWith(`https://huggingface.co/api/models/${ST}/tree/main`)) return json(ST_TREE);
  if (url.startsWith(`https://huggingface.co/api/models/${ST}?`)) return json({ id: ST, safetensors: { total: 135e6 } });
  if (url.startsWith(`https://huggingface.co/api/models/${REPO}?`)) return json({ id: REPO, gated: hf.gated });
  if (url.startsWith(`https://huggingface.co/${REPO}/resolve/main/`)) {
    if (hf.gated) return Promise.resolve(new Response("", { status: 401 }));
    if (hf.hang)
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(FILE.slice(0, 100));
              init?.signal?.addEventListener("abort", () => c.error(Object.assign(new Error("aborted"), { name: "AbortError" })));
            },
          }),
        ),
      );
    return Promise.resolve(new Response(FILE, { headers: { "content-length": String(FILE.length) } }));
  }
  return Promise.resolve(new Response("", { status: 404 }));
}

beforeAll(async () => {
  await startKeychain();
  await installLocalModels(() => {});
});
beforeEach(() => {
  ipc.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-local-"));
  ipc.sent = [];
  ipc.asked = [];
  ipc.pick = null;
  ipc.opened = [];
  // Where Ollama's and LM Studio's folders are looked for.
  for (const home of ["HOME", "USERPROFILE"]) vi.stubEnv(home, path.join(ipc.userData, "home"));
  vi.stubEnv("OLLAMA_MODELS", undefined);
  Object.assign(hf, { gated: false, hang: false, urls: [] });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(ipc.userData, { recursive: true, force: true });
});

type Status = { models: { id: string; repo?: string; quant?: string; path: string }[]; download: { status: string; error?: string }; suggestions: { top: boolean }[]; hardware: { memory: number } };

describe("local models over IPC", () => {
  it.each([
    ["local-models:status", {}],
    ["local-models:search", { query: "tiny" }],
    ["local-models:files", { repo: REPO }],
    ["local-models:download", { repo: REPO }],
    ["local-models:cancel-downloads", {}],
    ["local-models:dismiss", {}],
    ["local-models:use-found", { id: "x" }],
    ["local-models:install-mlx", {}],
    ["local-models:remove-mlx", {}],
    ["local-models:settings", { idleMinutes: 5 }],
    ["local-models:set-fast", { id: "x", on: false }],
    ["local-models:speed", { id: "x" }],
    ["local-models:start", { id: "x" }],
    ["local-models:stop", { id: "x" }],
    ["local-models:remove", { id: "x" }],
    ["local-models:choose-folder", {}],
    ["local-models:default-folder", {}],
    ["local-models:show-folder", {}],
    ["local-models:import-status", {}],
    ["local-models:import-check", { repo: "org/Tiny-ST" }],
    ["local-models:import-quant", { quant: "Q8_0" }],
    ["local-models:import-start", {}],
    ["local-models:import-cancel", {}],
    ["local-api:status", {}],
    ["local-api:set", { on: true }],
    ["local-api:new-key", {}],
  ])("refuses %s from another page", async (channel, arg) => {
    await expect(invoke(channel, arg, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect(hf.urls).toEqual([]);
  });

  it("searches Hugging Face for GGUF chat models with a fit for each", async () => {
    const results = await value<{ repo: string; fit: { level: string } | null }[]>(invoke("local-models:search", { query: "tiny" }));
    expect(results.map((r) => r.repo)).toEqual([REPO]);
    expect(results[0].fit?.level).toBe("fits");
    const u = new URL(hf.urls[0]);
    expect([u.host, u.searchParams.get("filter"), u.searchParams.get("search")]).toEqual(["huggingface.co", "gguf", "tiny"]);
  });

  it.each([
    ["local-models:search", { query: "" }],
    ["local-models:search", { query: "x".repeat(101) }],
    ["local-models:files", { repo: "../../etc" }],
    ["local-models:files", { repo: "https://evil.example/a" }],
    ["local-models:download", { repo: "a/../b" }],
    ["local-models:download", { url: "https://evil.example/m.gguf" }],
  ])("refuses %s with %o before fetching anything", async (channel, arg) => {
    expect((await invoke(channel, arg)).ok).toBe(false);
    expect(hf.urls).toEqual([]);
  });

  it("lists a repository's sizes with the one to get here", async () => {
    const files = await value<{ pick: string; quants: { quant: string }[] }>(invoke("local-models:files", { repo: REPO }));
    expect(files.quants.map((q) => q.quant)).toEqual(["Q4_K_M", "Q8_0"]);
    expect(files.pick).toBe("Tiny-Q8_0.gguf"); // a tiny model has room for Q8_0
  });

  it("downloads the picked size into the models folder and lists it", async () => {
    const got = await value<{ id: string; status: Status }>(invoke("local-models:download", { repo: REPO }));
    const m = got.status.models.find((x) => x.id === got.id)!;
    expect(m).toMatchObject({ repo: REPO, quant: "Q8_0" });
    expect(path.dirname(m.path)).toBe(path.join(ipc.userData, "models"));
    expect(readFileSync(m.path)).toEqual(Buffer.from(FILE));
    expect(got.status.download).toEqual({ status: "idle" });
    const phases = ipc.sent.filter((s) => s.channel === "local-models:progress").map((s) => (s.data as { status: string }).status);
    expect(phases.filter((p, i) => p !== phases[i - 1])).toEqual(["preparing", "downloading", "idle"]);
    // The curated suggestions leave nothing out for a downloaded repo they don't list.
    expect(got.status.suggestions.length).toBeGreaterThan(0);
    // Asked for again: refused, nothing written twice.
    expect(await value(invoke("local-models:download", { repo: REPO, file: "Tiny-Q8_0.gguf" }))).toMatchObject({ id: null });
    expect((await value<Status>(invoke("local-models:status", {}))).download).toMatchObject({ status: "failed" });
  });

  it("points saved connections of this computer's models at this launch's gateway, and leaves the others", async () => {
    const { id, status } = await value<{ id: string; status: Status & { gateway: { url: string; key: string } } }>(invoke("local-models:download", { repo: REPO }));
    const local = { id: localConnectionId(id), kind: "custom" as const, label: "This Mac: Tiny", baseUrl: "http://127.0.0.1:1/v1", key: "last-launch", models: [id] };
    const other = { id: "openai1", kind: "openai" as const, label: "OpenAI", baseUrl: "https://api.openai.com/v1", key: "sk-1", models: ["m"] };
    // As the page saves them: the header's encoding (web/src/lib/desktop/device-keys.ts).
    const now = decodeDeviceConnections(withGateway(encodeDeviceConnections([local, other])));
    expect(now[0]).toMatchObject({ id: local.id, baseUrl: status.gateway.url, key: status.gateway.key });
    expect(now[1]).toMatchObject(other);
  });

  it("downloads a size the user picked, but only one that is in the repository", async () => {
    expect(await value(invoke("local-models:download", { repo: REPO, file: "../../outside.gguf" }))).toMatchObject({ id: null });
    expect((await value<Status>(invoke("local-models:status", {}))).download).toMatchObject({ status: "failed" });
    await value(invoke("local-models:dismiss", {}));
    const got = await value<{ id: string; status: Status }>(invoke("local-models:download", { repo: REPO, file: "Tiny-Q4_K_M.gguf" }));
    expect(got.status.models.find((x) => x.id === got.id)?.quant).toBe("Q4_K_M");
    expect(existsSync(path.join(ipc.userData, "outside.gguf"))).toBe(false);
  });

  it.each([
    ["asks before a model too big for the memory and gets it on Download Anyway", 0, true],
    ["asks before a model too big for the memory and gets nothing on Cancel", 1, false],
  ])("%s", async (_name, answer, got) => {
    ipc.answer = answer;
    vi.spyOn(os, "totalmem").mockReturnValue(1024 ** 3);
    const r = await value<{ id: string | null; status: Status }>(invoke("local-models:download", { repo: REPO, file: "Tiny-Q4_K_M.gguf" }));
    expect(ipc.asked).toEqual([expect.stringMatching(/^Tiny Q4_K_M is too big for this (Mac|computer)$/)]);
    expect(r.status.download).toEqual({ status: "idle" });
    expect(r.status.models.map((m) => m.id)).toEqual(got ? [r.id] : []);
    expect(hf.urls.some((u) => u.includes("/resolve/main/"))).toBe(got);
  });

  it("doesn't ask about a model that fits", async () => {
    await value(invoke("local-models:download", { repo: REPO }));
    expect(ipc.asked).toEqual([]);
  });

  it("removes image add-ons and imatrix files an older build saved as models, and keeps the rest", async () => {
    const models = path.join(ipc.userData, "models");
    mkdirSync(models, { recursive: true });
    const names = ["M.mmproj-Q8_0.gguf", "mmproj-M-F16.gguf", "M.imatrix.gguf", "Kept-Q4_K_M.gguf", "mtp-Kept.gguf", "notes-mmproj.txt"];
    for (const n of names) writeFileSync(path.join(models, n), "x");
    writeFileSync(
      path.join(ipc.userData, "local-models.json"),
      JSON.stringify([{ id: "kept", name: "Kept", path: path.join(models, "Kept-Q4_K_M.gguf"), size: 1, managed: true, draft: { path: path.join(models, "mtp-Kept.gguf"), size: 1 } }]),
    );
    const s = await value<Status>(invoke("local-models:status", {}));
    expect(readdirSync(models).sort()).toEqual(["Kept-Q4_K_M.gguf", "mtp-Kept.gguf", "notes-mmproj.txt"]);
    expect(s.models.map((m) => m.id)).toEqual(["kept"]);
  });

  describe("the models folder", () => {
    type Folder = Status & { folder: { path: string; custom: boolean } };
    const picked = () => path.join(ipc.userData, "picked");

    it("saves new downloads in the folder picked in the native dialog, and deletes a removed one where it was saved", async () => {
      mkdirSync(picked());
      ipc.pick = picked();
      expect((await value<Folder>(invoke("local-models:choose-folder", {}))).folder).toEqual({ path: picked(), custom: true });
      const { id, status } = await value<{ id: string; status: Status }>(invoke("local-models:download", { repo: REPO }));
      const file = status.models.find((m) => m.id === id)!.path;
      expect(path.dirname(file)).toBe(picked());
      // Back to the default: the model stays where it is and keeps its place in the list.
      const back = await value<Folder>(invoke("local-models:default-folder", {}));
      expect(back.folder).toEqual({ path: path.join(ipc.userData, "models"), custom: false });
      expect(back.models.map((m) => m.path)).toEqual([file]);
      await value(invoke("local-models:show-folder", {}));
      expect(ipc.opened).toEqual([path.join(ipc.userData, "models")]);
      await value(invoke("local-models:remove", { id }));
      expect(existsSync(file)).toBe(false);
    });

    it("never deletes the user's own files in a folder they picked", async () => {
      mkdirSync(picked());
      for (const n of ["Mine-Q4_K_M.gguf", "mmproj-Mine-F16.gguf"]) writeFileSync(path.join(picked(), n), ggufFile({ "general.architecture": "llama" }, {}));
      ipc.pick = picked();
      await value(invoke("local-models:choose-folder", {}));
      ipc.pick = path.join(picked(), "Mine-Q4_K_M.gguf");
      const s = await value<Status>(invoke("local-models:add-file", {}));
      await value(invoke("local-models:remove", { id: s.models[0].id }));
      expect(readdirSync(picked()).sort()).toEqual(["Mine-Q4_K_M.gguf", "mmproj-Mine-F16.gguf"]);
    });

    it("refuses a folder it can't write in, keeps the one before, and cancel changes nothing", async () => {
      const notADir = path.join(ipc.userData, "a-file");
      writeFileSync(notADir, "x");
      ipc.pick = path.join(notADir, "models");
      expect(await invoke("local-models:choose-folder", {})).toMatchObject({ ok: false, error: expect.stringMatching(/can't save files in/) });
      ipc.pick = null;
      expect((await value<Folder>(invoke("local-models:choose-folder", {}))).folder).toEqual({ path: path.join(ipc.userData, "models"), custom: false });
    });

    it("isn't changed while a download runs", async () => {
      hf.hang = true;
      const first = invoke("local-models:download", { repo: REPO });
      await vi.waitFor(() => expect(ipc.sent.some((x) => (x.data as { status?: string })?.status === "downloading")).toBe(true));
      mkdirSync(picked());
      ipc.pick = picked();
      expect(await invoke("local-models:choose-folder", {})).toMatchObject({ ok: false, error: expect.stringMatching(/Another model is downloading/) });
      await value(invoke("local-models:cancel-downloads", {}));
      await first;
    });
  });

  it("ends a gated model's download as failed with what to do, until dismissed", async () => {
    hf.gated = true;
    expect(await value(invoke("local-models:download", { repo: REPO, file: "Tiny-Q4_K_M.gguf" }))).toMatchObject({ id: null });
    const s = await value<Status>(invoke("local-models:status", {}));
    expect(s.download.status).toBe("failed");
    expect(s.download.error).toMatch(/accept its terms on Hugging Face/);
    expect(readdirSync(path.join(ipc.userData, "models"))).toEqual([]);
    await value(invoke("local-models:dismiss", {}));
    expect((await value<Status>(invoke("local-models:status", {}))).download).toEqual({ status: "idle" });
  });

  it("runs one download at a time, and cancel removes the partial file", async () => {
    hf.hang = true;
    const first = invoke("local-models:download", { repo: REPO });
    await vi.waitFor(() => expect(ipc.sent.some((s) => (s.data as { status?: string })?.status === "downloading")).toBe(true));
    const second = await invoke("local-models:download", { repo: REPO });
    expect(second).toMatchObject({ ok: false, error: expect.stringMatching(/Another model is downloading/) });
    await value(invoke("local-models:cancel-downloads", {}));
    expect(await value(first)).toMatchObject({ id: null });
    expect((await value<Status>(invoke("local-models:status", {}))).download).toEqual({ status: "idle" });
    expect(readdirSync(path.join(ipc.userData, "models"))).toEqual([]);
  });

  /** Ollama's library in the temporary home, with one model named `tag` whose weights are `bytes`. */
  const ollama = (tag: string, bytes: Uint8Array) => {
    const root = path.join(ipc.userData, "home", ".ollama", "models");
    const digest = createHash("sha256").update(bytes).digest("hex");
    const manifests = path.join(root, "manifests", "registry.ollama.ai", "library", "tiny");
    for (const d of [manifests, path.join(root, "blobs")]) mkdirSync(d, { recursive: true });
    const file = path.join(root, "blobs", `sha256-${digest}`);
    writeFileSync(file, bytes);
    writeFileSync(path.join(manifests, tag), JSON.stringify({ layers: [{ mediaType: "application/vnd.ollama.image.model", digest: `sha256:${digest}` }] }));
    return file;
  };
  type Found = Status & { found: { id: string; name: string; app: string }[]; settings: { idleMinutes: number } };

  it("uses a model Ollama has in place: listed once, and its file stays when it is removed", async () => {
    const file = ollama("1b", ggufFile({ "general.architecture": "llama", "llama.context_length": 8192 }, {}));
    const before = await value<Found>(invoke("local-models:status", {}));
    expect(before.found).toMatchObject([{ name: "tiny:1b", app: "Ollama" }]);
    expect(JSON.stringify(before.found)).not.toContain(ipc.userData); // the page never gets another app's paths
    const used = await value<{ id: string; status: Found }>(invoke("local-models:use-found", { id: before.found[0].id }));
    expect(used.id).toBe("tiny-1b");
    expect(used.status.found).toEqual([]);
    expect(used.status.models.map((m) => m.id)).toEqual(["tiny-1b"]);
    // A second click adds nothing: it is no longer offered, and the file is known.
    expect((await value<{ id: string }>(invoke("local-models:use-found", { id: before.found[0].id }))).id).toBe("tiny-1b");
    const after = await value<Found>(invoke("local-models:remove", { id: "tiny-1b" }));
    expect([after.models.length, after.found.length, existsSync(file)]).toEqual([0, 1, true]);
  });

  it("says so when Ollama's file isn't one llama.cpp reads, and adds nothing", async () => {
    ollama("odd", FILE);
    const { found } = await value<Found>(invoke("local-models:status", {}));
    expect((await invoke("local-models:use-found", { id: found[0].id })).ok).toBe(false);
    expect((await value<Found>(invoke("local-models:status", {}))).models).toEqual([]);
  });

  it.each([
    ["local-models:use-found", { id: "/etc/passwd" }],
    ["local-models:settings", { idleMinutes: 7 }],
    ["local-models:settings", { idleMinutes: "5" }],
    ["local-models:settings", { context: 12_345 }],
    ["local-models:set-fast", { id: "nope", on: true }],
    ["local-models:start", { id: "../../model" }],
    ["local-models:speed", { id: "nope" }],
  ])("refuses %s with %o", async (channel, arg) => {
    expect((await invoke(channel, arg)).ok).toBe(false);
    expect((await value<Found>(invoke("local-models:status", {}))).settings).toEqual({ idleMinutes: 30, context: 0 });
  });

  it("keeps the idle time, the context length and a model's Faster replies switch", async () => {
    ollama("1b", ggufFile({ "general.architecture": "llama" }, {}));
    const [f] = (await value<Found>(invoke("local-models:status", {}))).found;
    const { id } = await value<{ id: string }>(invoke("local-models:use-found", { id: f.id }));
    await value(invoke("local-models:settings", { idleMinutes: 0 }));
    // The context length applies to every model, and the idle time set before stays.
    expect(await value(invoke("local-models:settings", { context: 8192 }))).toMatchObject({ settings: { idleMinutes: 0, context: 8192 }, models: [{ id, context: 8192 }] });
    await value(invoke("local-models:set-fast", { id, on: false }));
    expect(await value(invoke("local-models:status", {}))).toMatchObject({ settings: { idleMinutes: 0 }, models: [{ id, slow: true }] });
    expect(await value(invoke("local-models:set-fast", { id, on: true }))).toMatchObject({ models: [{ id, slow: false }] });
  });
});

describe("importing Safetensors weights over IPC", () => {
  type View = { status: string; source?: string; quant?: string; result?: number; download?: number; params?: number; error?: string; detail?: string };
  afterEach(async () => void (await invoke("local-models:import-cancel", {})));

  it.each([
    [{ repo: "../../etc" }],
    [{ repo: "/Users/me/models" }],
    [{ repo: "https://evil.example/org/Tiny-ST" }],
    [{}],
  ])("refuses %o before fetching anything", async (arg) => {
    expect((await invoke("local-models:import-check", arg)).ok).toBe(false);
    expect(hf.urls).toEqual([]);
  });

  it("reads a repository's size, shows what the import makes, lets the size change, and cancels", async () => {
    const v = await value<View>(invoke("local-models:import-check", { repo: `https://huggingface.co/${ST}` }));
    expect(v).toMatchObject({ status: "checked", source: ST, quant: "Q4_K_M", params: 135e6, download: 270e6 + 600 + 2000 });
    // Only data files: the repository's Python file is never fetched.
    expect(hf.urls.some((u) => u.includes("modeling_tiny"))).toBe(false);
    const q8 = await value<View>(invoke("local-models:import-quant", { quant: "q8_0" }));
    expect(q8).toMatchObject({ status: "checked", quant: "Q8_0" });
    expect(q8.result).toBeGreaterThan(v.result!);
    expect((await invoke("local-models:import-quant", { quant: "Q2_XXL" })).ok).toBe(false);
    expect(ipc.sent.filter((s) => s.channel === "local-models:import").map((s) => (s.data as View).status)).toEqual(["checking", "checked", "checked"]);
    expect(await value(invoke("local-models:import-cancel", {}))).toEqual({ status: "idle" });
    expect((await invoke("local-models:import-start", {})).ok).toBe(false);
  });

  it("says why a GGUF repository isn't imported", async () => {
    expect(await value<View>(invoke("local-models:import-check", { repo: REPO }))).toMatchObject({ status: "failed", error: "source", detail: "gguf" });
  });

  it("leaves things as they were when the folder dialog is cancelled", async () => {
    expect(await value(invoke("local-models:import-check", { folder: true }))).toEqual({ status: "idle" });
  });
});

describe("the local API over IPC", () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const srv = createServer().listen(0, "127.0.0.1", () => {
        const p = (srv.address() as { port: number }).port;
        srv.close(() => resolve(p));
      });
    });
  type Api = { state: { status: string }; on: boolean; port: number; key: string; origins: string[]; url: string };

  it("is off until turned on; then makes a key, keeps it encrypted, and answers on the port", async () => {
    expect(await value(invoke("local-api:status", {}))).toMatchObject({ state: { status: "off" }, on: false, key: "" });
    const port = await freePort();
    const on = await value<Api>(invoke("local-api:set", { on: true, port, origins: ["https://app.example/"] }));
    expect(on).toMatchObject({ state: { status: "on" }, on: true, port, origins: ["https://app.example"], url: `http://127.0.0.1:${port}/v1` });
    expect(on.key).toMatch(/^ngtr-local-[\w-]{43}$/);
    expect(readFileSync(path.join(ipc.userData, "local-api.json"), "utf8")).not.toContain(on.key);
    vi.unstubAllGlobals(); // the real fetch, for the real server
    const list = await fetch(`${on.url}/models`, { headers: { authorization: `Bearer ${on.key}` } });
    expect(list.status).toBe(200);
    // A new key: the old one stops working at once.
    const renewed = await value<Api>(invoke("local-api:new-key", {}));
    expect(renewed.key).not.toBe(on.key);
    expect((await fetch(`${on.url}/models`, { headers: { authorization: `Bearer ${on.key}` } })).status).toBe(401);
    expect(await value(invoke("local-api:set", { on: false }))).toMatchObject({ state: { status: "off" }, key: renewed.key });
    await expect(fetch(`${on.url}/models`)).rejects.toThrow();
  });

  it.each([
    [{ on: true, port: 80 }, /port from 1024/],
    [{ on: true, origins: ["https://*.example"] }, /isn't a web address/],
  ])("refuses %o and stays off", async (arg, error) => {
    const r = await invoke("local-api:set", arg);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(error) });
    expect(await value(invoke("local-api:status", {}))).toMatchObject({ state: { status: "off" }, on: false });
  });
});
