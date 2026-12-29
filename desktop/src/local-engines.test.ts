/**
 * Downloading, checking and choosing a GPU engine (local-engines.ts, docs/product/local-models.md#faster-gpu-engines),
 * with real archives made here and pinned in a stand-in llama-server.json: `fetch` serves them as llama.cpp's release
 * would, and the unpacked llama-server is a script that lists the devices a real one would.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ files: new Map<string, Buffer>() }));

vi.mock("../llama-server.json", async () => {
  const { execFileSync: run } = await import("node:child_process");
  const { mkdtempSync: tmp, mkdirSync: mk, writeFileSync: write, readFileSync: read, chmodSync } = await import("node:fs");
  const { createHash: hash } = await import("node:crypto");
  const nodePath = await import("node:path");
  const nodeOs = await import("node:os");
  /** A release archive with one top folder, as llama.cpp's Linux ones have. */
  const archive = (name: string, files: Record<string, string>) => {
    const dir = tmp(nodePath.join(nodeOs.tmpdir(), "engine-src-"));
    mk(nodePath.join(dir, "llama-b1"));
    for (const [f, text] of Object.entries(files)) {
      write(nodePath.join(dir, "llama-b1", f), text);
      chmodSync(nodePath.join(dir, "llama-b1", f), 0o755);
    }
    const out = nodePath.join(dir, name);
    run("tar", ["-czf", out, "-C", dir, "llama-b1"]);
    const bytes = read(out);
    fake.files.set(name, bytes);
    return { file: name, sha256: hash("sha256").update(bytes).digest("hex"), size: bytes.length };
  };
  const sees = archive("llama-b1-bin-ubuntu-cuda-13.5-x64.tar.gz", { "llama-server": '#!/bin/sh\necho "Available devices:"\necho "  CUDA0: Fake GPU (100 MiB, 90 MiB free)"\n' });
  const runtime = archive("cudart-llama-b1-bin-ubuntu-cuda-13.5-x64.tar.gz", { "libcudart.so.13": "runtime" });
  const blind = archive("llama-b1-bin-ubuntu-rocm-10.0-x64.tar.gz", { "llama-server": '#!/bin/sh\necho "Available devices:"\necho "  Vulkan0: Fake GPU (100 MiB)"\n' });
  const here = `${process.platform}-${process.arch}`;
  return {
    default: {
      build: "b1",
      engines: {
        "cuda-13": { gpu: "nvidia", archives: { [here]: [sees, runtime] } },
        "cuda-12": { gpu: "nvidia", archives: {} },
        rocm: { gpu: "amd", archives: { [here]: [blind] } },
      },
    },
  };
});

const { createEngines } = await import("./local-engines");

let dir: string;
const words = { noBuild: () => "no build", notInstalled: () => "not installed", badHash: (f: string) => `bad hash: ${f}`, noDevice: (log: string) => `no device: ${log}`, download: (s: number) => `http ${s}` };
const engines = () => createEngines({ dir: () => dir, words });
const never = new AbortController().signal;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "engines-"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const name = String(url).split("/").pop()!;
      const bytes = fake.files.get(name);
      return bytes ? new Response(new Uint8Array(bytes)) : new Response("", { status: 404 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("a GPU engine", () => {
  it("downloads every archive of it, unpacks them into one folder, checks it sees the GPU, and is used from then on", async () => {
    const e = engines();
    expect(e.current()).toBeNull();
    const got = await e.install("cuda-13", never, () => undefined);
    expect(got).toEqual({ name: "cuda-13", build: "b1", devices: ["Fake GPU"] });
    expect(existsSync(path.join(dir, "cuda-13", "libcudart.so.13"))).toBe(true);
    expect(e.current()).toEqual({ name: "cuda-13", file: path.join(dir, "cuda-13", "llama-server") });
    // The archives go once unpacked.
    expect(existsSync(path.join(dir, "cache"))).toBe(false);
  });

  it("is removed again when it doesn't see a GPU, and the bundled engine stays", async () => {
    const e = engines();
    await expect(e.install("rocm", never, () => undefined)).rejects.toThrow(/no device: .*Vulkan0/);
    expect(existsSync(path.join(dir, "rocm"))).toBe(false);
    expect(e.current()).toBeNull();
  });

  it("refuses an archive whose SHA-256 isn't the pinned one, and runs nothing from it", async () => {
    const real = fake.files.get("llama-b1-bin-ubuntu-cuda-13.5-x64.tar.gz")!;
    fake.files.set("llama-b1-bin-ubuntu-cuda-13.5-x64.tar.gz", Buffer.concat([real.subarray(0, -1), Buffer.from([real.at(-1)! ^ 1])]));
    try {
      await expect(engines().install("cuda-13", never, () => undefined)).rejects.toThrow(/bad hash: llama-b1-bin-ubuntu-cuda-13.5-x64/);
      expect(existsSync(path.join(dir, "cuda-13"))).toBe(false);
    } finally {
      fake.files.set("llama-b1-bin-ubuntu-cuda-13.5-x64.tar.gz", real);
    }
  });

  it("goes back to the bundled engine when it fails, saying which, and Use tries it again", async () => {
    const e = engines();
    await e.install("cuda-13", never, () => undefined);
    e.failed("cuda-13", "CUDA error: no kernel image is available");
    expect(e.current()).toBeNull();
    expect((await e.status()).failed).toMatchObject({ name: "cuda-13", log: "CUDA error: no kernel image is available" });
    e.use("cuda-13");
    expect(e.current()?.name).toBe("cuda-13");
    expect((await e.status()).failed).toBeNull();
  });

  it("isn't used once it is from an older build, until it is installed again", async () => {
    const e = engines();
    await e.install("cuda-13", never, () => undefined);
    const file = path.join(dir, "cuda-13", "engine.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), build: "b0" }));
    expect(e.current()).toBeNull();
    expect((await e.status()).engines.find((x) => x.name === "cuda-13")).toMatchObject({ installed: false, outdated: true });
  });

  it("refuses to be used before it is installed, and removing the one in use goes back to the bundled one", async () => {
    const e = engines();
    expect(() => e.use("cuda-13")).toThrow("not installed");
    await e.install("cuda-13", never, () => undefined);
    await e.remove("cuda-13");
    expect(e.current()).toBeNull();
    expect(existsSync(path.join(dir, "cuda-13"))).toBe(false);
  });
});
