/**
 * local-models.ts's IPC handlers, through the raw message the page sends and the real sender check (desktop/AGENTS.md#tests):
 * Hugging Face search, file lists and downloads, with `fetch` answering as Hugging Face does and `userData` in a
 * temporary folder. Only the system is stood in for (app-host/system.ts).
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
  keychain: true,
}));

vi.mock("./app-host/system", () => ({
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => ipc.handlers.set(channel, fn) },
  app: { getPath: () => ipc.userData, getPreferredSystemLanguages: () => ["en-US"] },
  dialog: {
    showOpenDialog: async () => (ipc.pick ? { canceled: false, filePaths: [ipc.pick] } : { canceled: true, filePaths: [] }),
    showSaveDialog: async () => (ipc.pick ? { canceled: false, filePath: ipc.pick } : { canceled: true }),
    showMessageBox: async (...args: unknown[]) => {
      ipc.asked.push((args.at(-1) as { message: string }).message);
      return { response: ipc.answer };
    },
  },
  // The keychain, as a reversible stand-in: what is written is never the plain settings.
  safeStorage: {
    isAsyncEncryptionAvailable: async () => ipc.keychain,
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

/** A model with an image encoder, which every repository names the same. */
const SEES = "org/Sees-GGUF";
const SEES_TREE = [
  { type: "file", path: "Sees-Q4_K_M.gguf", size: 130, lfs: { size: FILE.length } },
  { type: "file", path: "Sees-Q8_0.gguf", size: 130, lfs: { size: FILE.length * 2 } },
  { type: "file", path: "mmproj-F16.gguf", size: 130, lfs: { size: 1024 } },
];

/** What Hugging Face answers, by address; `hang` makes file downloads never finish (for cancel). */
const hf = { gated: false, hang: false, urls: [] as string[] };
function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  hf.urls.push(url);
  const json = (v: unknown) => Promise.resolve(new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }));
  if (url.startsWith("https://huggingface.co/api/models?")) return json(SEARCH);
  if (url.startsWith(`https://huggingface.co/api/models/${REPO}/tree/main`)) return json(TREE);
  if (url.startsWith(`https://huggingface.co/api/models/${SEES}/tree/main`)) return json(SEES_TREE);
  if (url.startsWith(`https://huggingface.co/${SEES}/resolve/main/`)) return Promise.resolve(new Response(FILE));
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
  ipc.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-local-"));
  await startKeychain();
  await installLocalModels(() => {}, null);
  await invoke("local-api:set", { on: false });
  rmSync(ipc.userData, { recursive: true, force: true });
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
    ["local-models:set-images", { id: "x", on: false }],
    ["local-models:get-images", { id: "x" }],
    ["local-models:voices", { id: "x" }],
    ["local-models:speak", { id: "x", text: "hi" }],
    ["local-models:transcribe", { id: "x", audio: new Uint8Array(1) }],
    ["local-models:decide", { id: "x", state: "s", questions: [] }],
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

  describe("images", () => {
    type Seen = { models: { id: string; path: string; size: number; images: string | null }[] };
    const file = (name: string) => path.join(ipc.userData, "models", name);
    const encoder = "org--Sees-GGUF.mmproj-F16.gguf";

    it("downloads a model's image encoder with it, and keeps it until the last size that uses it is removed", async () => {
      const a = await value<{ id: string; status: Seen }>(invoke("local-models:download", { repo: SEES, file: "Sees-Q4_K_M.gguf" }));
      expect(a.status.models).toMatchObject([{ images: "on", size: FILE.length }]);
      expect(JSON.stringify(a.status.models)).not.toContain(encoder);
      const b = await value<{ id: string }>(invoke("local-models:download", { repo: SEES, file: "Sees-Q8_0.gguf" }));
      await value(invoke("local-models:remove", { id: a.id }));
      expect(existsSync(file(encoder))).toBe(true);
      await value(invoke("local-models:remove", { id: b.id }));
      expect(readdirSync(path.join(ipc.userData, "models"))).toEqual([]);
    });

    it("turns off and on again", async () => {
      const { id } = await value<{ id: string }>(invoke("local-models:download", { repo: SEES }));
      expect(await value(invoke("local-models:set-images", { id, on: false }))).toMatchObject({ models: [{ images: "off" }] });
      expect(await value(invoke("local-models:set-images", { id, on: true }))).toMatchObject({ models: [{ images: "on" }] });
    });

    it("gets the encoder of a model downloaded before, and says when there is none", async () => {
      mkdirSync(path.join(ipc.userData, "models"));
      const old = (id: string, repo: string) => ({ id, name: id, path: file(`${id}.gguf`), size: 1, managed: true, repo, quant: "Q4_K_M" });
      const list = [old("sees", SEES), old("tiny", REPO)];
      for (const m of list) writeFileSync(m.path, "x");
      writeFileSync(path.join(ipc.userData, "local-models.json"), JSON.stringify(list));
      expect((await value<Seen>(invoke("local-models:status", {}))).models.map((m) => m.images)).toEqual(["get", "get"]);
      await value(invoke("local-models:get-images", { id: "sees" }));
      expect(existsSync(file(encoder))).toBe(true);
      const after = await value<Seen & Status>(invoke("local-models:get-images", { id: "tiny" }));
      expect(after.models.map((m) => m.images)).toEqual(["on", null]);
      expect(after.download).toMatchObject({ status: "failed", error: expect.stringContaining("reads text only") });
      expect((await invoke("local-models:get-images", { id: "tiny" })).ok).toBe(false);
    });

    it("uses the encoder beside the user's own file only when it was made for that model", async () => {
      const own = path.join(ipc.userData, "own");
      mkdirSync(own);
      writeFileSync(path.join(own, "Mine.gguf"), ggufFile({ "general.architecture": "llama", "llama.embedding_length": 64 }, {}));
      const put = (width: number) => writeFileSync(path.join(own, "mmproj-F16.gguf"), ggufFile({ "general.architecture": "clip", "clip.vision.projection_dim": width }, {}));
      ipc.pick = path.join(own, "Mine.gguf");
      put(32);
      const wrong = await value<Seen>(invoke("local-models:add-file", {}));
      expect(wrong.models).toMatchObject([{ images: null }]);
      await value(invoke("local-models:remove", { id: wrong.models[0].id }));
      put(64);
      expect(await value(invoke("local-models:add-file", {}))).toMatchObject({ models: [{ images: "on" }] });
    });
  });

  describe("speech and decision models", () => {
    type Row = { id: string; jobs: string[]; offered: boolean; images: string | null; drafts: string | null };
    type Seen = { models: Row[]; settings: { speakWith: string | null; speakVoice: string | null; listenWith: string | null } };
    const own = () => path.join(ipc.userData, "own");
    /** Adds a model of the user's own, with its second file beside it when given. */
    const add = async (name: string, meta: Parameters<typeof ggufFile>[0], encoder?: Parameters<typeof ggufFile>[0]) => {
      const at = path.join(own(), name);
      mkdirSync(at, { recursive: true });
      ipc.pick = path.join(at, `${name}.gguf`);
      writeFileSync(ipc.pick, ggufFile({ "general.architecture": "x", "x.embedding_length": 64, ...meta }, {}));
      if (encoder) writeFileSync(path.join(at, "mmproj.gguf"), ggufFile({ "general.architecture": "clip", ...encoder }, {}));
      const s = await value<Seen>(invoke("local-models:add-file", {}));
      return s.models.at(-1)!;
    };
    const voice = { "clip.has_gen_audio_encoder": true, "clip.gen.audio.projection_dim": 64 };
    const ears = { "clip.has_audio_encoder": true, "clip.audio.projection_dim": 64 };

    it.each<[string, Parameters<typeof ggufFile>[0], Parameters<typeof ggufFile>[0] | undefined, string[]]>([
      ["a chat model", {}, undefined, ["chat"]],
      ["one with a voice in its second file", {}, voice, ["speak"]],
      ["one that copies a voice, which isn't hearing", {}, { ...voice, ...ears, "clip.audio.projector_type": "qwen3tts_spkenc" }, ["speak"]],
      ["one tagged for transcription", { "general.tags": ["automatic-speech-recognition"] }, ears, ["listen"]],
      ["a chat model that hears", {}, ears, ["chat", "listen"]],
      ["one that hears and speaks", {}, { ...voice, ...ears }, ["chat", "listen", "speak"]],
      ["a decision model", { "x.decision.type": "nimble" }, undefined, ["decide"]],
      ["a decision model that also writes", { "x.decision.type": "granite-switch" }, undefined, ["chat", "decide"]],
    ])("tells %s from its files, and offers only the ones that chat", async (_name, meta, encoder, jobs) => {
      const m = await add("Model", meta, encoder);
      expect(m.jobs).toEqual(jobs);
      expect(m.offered).toBe(jobs.includes("chat"));
      expect(m.images).toBeNull();
    });

    it("speaks and listens with the model the user picks, only if it does that, until it is removed", async () => {
      const kokoro = await add("Kokoro", {}, voice);
      const chat = await add("Chat", {});
      expect((await invoke("local-models:settings", { speakWith: chat.id })).ok).toBe(false);
      expect((await invoke("local-models:settings", { listenWith: kokoro.id })).ok).toBe(false);
      await value(invoke("local-models:settings", { speakWith: kokoro.id }));
      expect((await value<Seen>(invoke("local-models:settings", { speakVoice: "af_heart" }))).settings).toMatchObject({ speakWith: kokoro.id, speakVoice: "af_heart", listenWith: null });
      await value(invoke("local-models:remove", { id: kokoro.id }));
      expect((await value<Seen>(invoke("local-models:status", {}))).settings.speakWith).toBeNull();
    });

    it("says what is missing when a speech model came without its second file", async () => {
      const m = await add("Alone", { "general.tags": ["text-to-speech"] });
      expect(m.jobs).toEqual(["speak"]);
      expect(await invoke("local-models:start", { id: m.id })).toMatchObject({ ok: false, error: expect.stringContaining("mmproj") });
    });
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
  type Found = Status & { found: { id: string; name: string; app: string }[]; settings: { idleMinutes: number; loadWhen: string; loadIn: string } };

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
    ["local-models:settings", { loadWhen: "always" }],
    ["local-models:settings", { loadIn: "phone" }],
    ["local-models:settings", { cacheGb: 1000 }],
    ["local-models:set-fast", { id: "nope", on: true }],
    ["local-models:set-images", { id: "nope", on: true }],
    ["local-models:get-images", { id: "nope" }],
    ["local-models:start", { id: "../../model" }],
    ["local-models:speed", { id: "nope" }],
  ])("refuses %s with %o", async (channel, arg) => {
    expect((await invoke(channel, arg)).ok).toBe(false);
    expect((await value<Found>(invoke("local-models:status", {}))).settings).toEqual({ idleMinutes: 30, loadWhen: "open", loadIn: "both", context: 0, speakWith: null, speakVoice: null, listenWith: null });
  });

  it("keeps when and where models load ahead, each apart from the other", async () => {
    await value(invoke("local-models:settings", { loadWhen: "pick" }));
    await value(invoke("local-models:settings", { loadIn: "code" }));
    expect((await value<Found>(invoke("local-models:status", {}))).settings).toMatchObject({ idleMinutes: 30, loadWhen: "pick", loadIn: "code" });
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

describe("MLX conversations kept on disk", () => {
  type Kept = { cache: { gb: number; size: number } };
  const dir = () => path.join(ipc.userData, "mlx-conversations");
  const write = () => (mkdirSync(dir(), { recursive: true }), writeFileSync(path.join(dir(), "a.safetensors"), "12345"));

  it("are off until the user picks a size, and are deleted when they clear or turn them off", async () => {
    expect((await value<Kept>(invoke("local-models:status", {}))).cache).toEqual({ gb: 0, size: 0 });
    await value(invoke("local-models:settings", { cacheGb: 5 }));
    for (const [channel, arg, gb] of [["local-models:clear-cache", {}, 5], ["local-models:settings", { cacheGb: 0 }, 0]] as const) {
      write();
      expect((await value<Kept>(invoke("local-models:status", {}))).cache.size).toBe(5);
      expect((await value<Kept>(invoke(channel, arg))).cache).toEqual({ gb, size: 0 });
      expect(existsSync(dir())).toBe(false);
    }
  });
});

describe("your own models over IPC", () => {
  type Own = { id: string; name: string; jobs: string[]; custom?: { base: string; system: string; adapter: { name: string } | null; scale: number } };
  const status = () => value<{ models: Own[] }>(invoke("local-models:status", {}));
  const file = (name: string, meta: Record<string, string>) => {
    const at = path.join(ipc.userData, name);
    writeFileSync(at, ggufFile({ "general.architecture": "llama", ...meta }, {}));
    return at;
  };
  const lora = { "general.type": "adapter", "adapter.type": "lora" };
  const pick = (at: string | null) => void (ipc.pick = at);
  const adapter = async (at: string) => (pick(at), value<{ token: string; name: string }>(invoke("local-models:custom-adapter", {})));
  const adapters = () => (existsSync(path.join(ipc.userData, "adapters")) ? readdirSync(path.join(ipc.userData, "adapters")) : []);
  async function base(name = "base.gguf", meta = {}): Promise<string> {
    pick(file(name, meta));
    await value(invoke("local-models:add-file", {}));
    return (await status()).models.find((m) => !m.custom)!.id;
  }

  it("saves one on a model here, lists it, changes it, and gives it back with its base removed last", async () => {
    const on = await base();
    const { token } = await adapter(file("style.gguf", lora));
    const { id } = await value<{ id: string }>(invoke("local-models:custom-save", { name: "Mine", base: on, system: "Be brief.", options: { temperature: 0.1 }, scale: 0.5, adapter: token }));
    expect((await status()).models.find((m) => m.id === id)).toMatchObject({ name: "Mine", jobs: ["chat"], custom: { base: on, system: "Be brief.", adapter: { name: "style.gguf" }, scale: 0.5 } });
    expect(JSON.stringify((await status()).models)).not.toContain(path.join(ipc.userData, "adapters"));

    // Its adapter stays when the change doesn't name one, and goes with its file when the change says none.
    await value(invoke("local-models:custom-save", { id, name: "Mine 2", base: on }));
    expect(adapters()).toHaveLength(1);
    await value(invoke("local-models:custom-save", { id, name: "Mine 2", base: on, adapter: null }));
    expect([(await status()).models.find((m) => m.id === id)?.custom?.adapter, adapters()]).toEqual([null, []]);

    expect((await invoke("local-models:remove", { id: on })).ok).toBe(false);
    await value(invoke("local-models:remove", { id }));
    await value(invoke("local-models:remove", { id: on }));
    expect((await status()).models).toEqual([]);
  });

  it("goes to a file and back, and is only saved once the user says so", async () => {
    const on = await base();
    const { token } = await adapter(file("style.gguf", lora));
    const { id } = await value<{ id: string }>(invoke("local-models:custom-save", { name: "Mine", base: on, system: "Be brief.", adapter: token }));
    pick(path.join(ipc.userData, "mine.ngtrmodel"));
    expect(await value(invoke("local-models:custom-share", { id }))).toBe(true);
    const draft = await value<{ base: null; adapter: { token: string } }>(invoke("local-models:custom-open", {}));
    expect(draft).toMatchObject({ name: "Mine", system: "Be brief.", base: null, wants: { name: expect.any(String) }, adapter: { name: "style.gguf" } });
    expect((await status()).models).toHaveLength(2);
    await value(invoke("local-models:custom-save", { ...draft, base: on, adapter: draft.adapter.token }));
    expect((await status()).models).toHaveLength(3);
  });

  it("refuses a base, an adapter or a setting it can't use, and saves nothing", async () => {
    const on = await base();
    const other = await adapter(file("other.gguf", { ...lora, "general.architecture": "qwen3" }));
    for (const arg of [{ base: "nope" }, { name: "" }, { options: { temperature: 9 } }, { adapter: "/etc/passwd" }, { adapter: other.token }, { id: on }]) {
      expect((await invoke("local-models:custom-save", { name: "Mine", base: on, ...arg })).ok, JSON.stringify(arg)).toBe(false);
    }
    const { id } = await value<{ id: string }>(invoke("local-models:custom-save", { name: "Mine", base: on }));
    expect((await invoke("local-models:custom-save", { name: "On mine", base: id })).ok).toBe(false);
    pick(file("plain.gguf", {}));
    expect((await invoke("local-models:custom-adapter", {})).ok).toBe(false);
    expect((await invoke("local-models:custom-open", {})).ok).toBe(false);
    pick(file("lora.gguf", lora));
    expect((await invoke("local-models:add-file", {})).ok).toBe(false);
    expect([(await status()).models.length, adapters()]).toEqual([2, []]);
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

  /** A start of the app with what userData holds, and what the settings then say. The usual port may be taken here, so only they count. */
  async function start(): Promise<Api> {
    vi.resetModules();
    await (await import("./keychain")).startKeychain();
    await (await import("./local-models")).installLocalModels(() => {}, null);
    return value<Api>(invoke("local-api:status", {}));
  }

  it("is on from the first start with a key of its own, and stays as it was left", async () => {
    const first = await start();
    expect(first).toMatchObject({ on: true, origins: [] });
    expect(first.key).toMatch(/^ngtr-local-[\w-]{43}$/);
    expect(readFileSync(path.join(ipc.userData, "local-api.json"), "utf8")).not.toContain(first.key);
    await invoke("local-api:set", { on: false });
    expect(await start()).toMatchObject({ on: false, key: first.key, state: { status: "off" } });
  });

  it("stays off when its settings can't be read, and leaves the file", async () => {
    writeFileSync(path.join(ipc.userData, "local-api.json"), "not sealed");
    expect(await start()).toMatchObject({ on: false, state: { status: "off" } });
    expect(readFileSync(path.join(ipc.userData, "local-api.json"), "utf8")).toBe("not sealed");
  });

  it("stays off without a keychain to keep its key in", async () => {
    ipc.keychain = false;
    try {
      expect(await start()).toMatchObject({ on: false, state: { status: "off" } });
      expect(existsSync(path.join(ipc.userData, "local-api.json"))).toBe(false);
    } finally {
      ipc.keychain = true;
      await start();
      await invoke("local-api:set", { on: false });
    }
  });

  it("turned on, makes a key, keeps it encrypted, and answers on the port", async () => {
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
