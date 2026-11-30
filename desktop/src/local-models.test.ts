/**
 * local-models.ts's IPC handlers, through the raw message the page sends and the real sender check (desktop/AGENTS.md#tests):
 * Hugging Face search, file lists and downloads, with `fetch` answering as Hugging Face does and `userData` in a
 * temporary folder. Only Electron is stood in for.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  sent: [] as { channel: string; data: unknown }[],
}));

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => ipc.handlers.set(channel, fn) },
  app: { getPath: () => ipc.userData, getPreferredSystemLanguages: () => ["en-US"] },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => [{ webContents: { send: (channel: string, data: unknown) => ipc.sent.push({ channel, data }) } }],
  },
}));

const { installLocalModels } = await import("./local-models");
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

/** What Hugging Face answers, by address; `hang` makes file downloads never finish (for cancel). */
const hf = { gated: false, hang: false, urls: [] as string[] };
function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  hf.urls.push(url);
  const json = (v: unknown) => Promise.resolve(new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }));
  if (url.startsWith("https://huggingface.co/api/models?")) return json(SEARCH);
  if (url.startsWith(`https://huggingface.co/api/models/${REPO}/tree/main`)) return json(TREE);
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

beforeAll(() => installLocalModels());
beforeEach(() => {
  ipc.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-local-"));
  ipc.sent = [];
  Object.assign(hf, { gated: false, hang: false, urls: [] });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});
afterEach(() => {
  vi.unstubAllGlobals();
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

  it("downloads a size the user picked, but only one that is in the repository", async () => {
    expect(await value(invoke("local-models:download", { repo: REPO, file: "../../outside.gguf" }))).toMatchObject({ id: null });
    expect((await value<Status>(invoke("local-models:status", {}))).download).toMatchObject({ status: "failed" });
    await value(invoke("local-models:dismiss", {}));
    const got = await value<{ id: string; status: Status }>(invoke("local-models:download", { repo: REPO, file: "Tiny-Q4_K_M.gguf" }));
    expect(got.status.models.find((x) => x.id === got.id)?.quant).toBe("Q4_K_M");
    expect(existsSync(path.join(ipc.userData, "outside.gguf"))).toBe(false);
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
});
