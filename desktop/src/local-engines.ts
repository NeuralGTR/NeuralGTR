/**
 * The optional CUDA and ROCm engines (docs/product/local-models.md#faster-gpu-engines): what this computer has, the
 * download of the archives pinned in llama-server.json (each checked against its SHA-256), the check that the engine
 * sees the GPU (`--list-devices`), which engine runs models, and the fallback to the bundled one when it fails to start.
 * The rules are in local-engines-rules.ts. Used by local-core.ts, so by the app and `ngtr models` alike; no Electron.
 */

import { createHash } from "node:crypto";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Locale } from "@/messages";

import { execFile } from "./start.js";
import { translator } from "./i18n.js";
import {
  BUILD,
  ENGINES,
  ENGINE_NAMES,
  archivesFor,
  choiceFrom,
  devicesIn,
  installedFrom,
  parseAdapters,
  parseNvidiaDrivers,
  pickEngine,
  type Choice,
  type EngineName,
  type GpuInfo,
  type Installed,
  type Offer,
} from "./local-engines-rules.js";

const EXE = process.platform === "win32" ? "llama-server.exe" : "llama-server";
const RELEASES = "https://github.com/ggml-org/llama.cpp/releases/download";

const run = (file: string, args: string[], timeout = 4000) =>
  new Promise<string>((resolve) => execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, out, errOut) => resolve(err && !out ? String(errOut ?? "") : `${out}\n${errOut ?? ""}`)));

let probe: Promise<GpuInfo> | null = null;

/** This computer's NVIDIA and AMD GPUs and drivers, read once. */
export function detectGpus(): Promise<GpuInfo> {
  probe ??= (async () => {
    const info: GpuInfo = { nvidia: [], amd: [], rocm: false };
    if (process.platform === "darwin") return info;
    info.nvidia = parseNvidiaDrivers(await run("nvidia-smi", ["--query-gpu=name,driver_version,compute_cap", "--format=csv,noheader"]));
    if (process.platform === "linux") {
      try {
        for (const card of readdirSync("/sys/class/drm")) {
          const vendor = `/sys/class/drm/${card}/device/vendor`;
          if (/^card\d+$/.test(card) && existsSync(vendor) && readFileSync(vendor, "utf8").trim() === "0x1002") info.amd.push({ name: "AMD GPU" });
        }
      } catch {
        // no DRM devices (a container without --device /dev/dri)
      }
      info.rocm = existsSync("/opt/rocm") || (await run("rocminfo", [])).includes("gfx");
    } else if (process.platform === "win32") {
      info.amd = parseAdapters(
        await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + '|' + $_.AdapterCompatibility }"], 10_000),
      );
    }
    return info;
  })();
  return probe;
}

const sha256 = async (file: string) => {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
};

export interface EngineWords {
  noBuild: () => string;
  notInstalled: () => string;
  badHash: (file: string) => string;
  noDevice: (log: string) => string;
  download: (status: number) => string;
}

export type Engines = ReturnType<typeof createEngines>;

/** The engines in `dir`, with their words in the user's language. */
export function enginesIn(dir: () => string, locale: Locale | (() => Locale)): Engines {
  const t = translator("desktop.localModels.engine", locale);
  return createEngines({
    dir,
    words: {
      noBuild: () => t("noBuild"),
      notInstalled: () => t("notInstalled"),
      badHash: (file) => t("badHash", { file }),
      noDevice: (log) => t("noDevice", { log }),
      download: (status) => t("download", { status }),
    },
  });
}

/** `dir`: where engines live (`<userData>/engines`, or the server's `<data>/engines` or NEURALGTR_ENGINES). */
export function createEngines(o: { dir: () => string; words: EngineWords }) {
  const useFile = () => path.join(o.dir(), "use.json");
  const folder = (name: EngineName) => path.join(o.dir(), name);

  function choice(): Choice {
    try {
      return choiceFrom(JSON.parse(readFileSync(useFile(), "utf8")));
    } catch {
      return choiceFrom(null);
    }
  }
  const saveChoice = (c: Choice) => {
    mkdirSync(o.dir(), { recursive: true });
    writeFileSync(useFile(), JSON.stringify(c));
  };

  /** An engine downloaded and checked for this build, or null (missing, or from an older build). */
  function installed(name: EngineName): Installed | null {
    try {
      const i = installedFrom(JSON.parse(readFileSync(path.join(folder(name), "engine.json"), "utf8")));
      return i && i.build === BUILD && existsSync(path.join(folder(name), EXE)) ? i : null;
    } catch {
      return null;
    }
  }

  /** The llama-server of the engine models run on, or null for the bundled one. */
  function current(): { name: EngineName; file: string } | null {
    const { use } = choice();
    return use && installed(use) ? { name: use, file: path.join(folder(use), EXE) } : null;
  }

  async function status() {
    const gpu = await detectGpus();
    const offer: Offer = pickEngine(gpu, process.platform, process.arch);
    const c = choice();
    return {
      offer,
      using: current()?.name ?? null,
      failed: c.failed,
      engines: ENGINE_NAMES.flatMap((name) => {
        const archives = archivesFor(name, process.platform, process.arch);
        if (!archives) return [];
        const i = installed(name);
        // A folder from an older build: Update gets this one's.
        const outdated = !i && existsSync(folder(name));
        return [{ name, gpu: ENGINES[name].gpu, size: archives.reduce((n, a) => n + a.size, 0), installed: !!i, outdated, devices: i?.devices ?? [] }];
      }),
    };
  }

  /**
   * Downloads an engine's archives, checks each against its pin, unpacks them into one folder and checks that it sees a
   * GPU, then makes it the engine models run on. `check: false` skips the GPU check (a Docker image built without one).
   */
  async function install(name: EngineName, signal: AbortSignal, progress: (done: number, total: number) => void, check = true): Promise<Installed> {
    const archives = archivesFor(name, process.platform, process.arch);
    if (!archives) throw new Error(o.words.noBuild());
    const total = archives.reduce((n, a) => n + a.size, 0);
    const cache = path.join(o.dir(), "cache");
    mkdirSync(cache, { recursive: true });
    let done = 0;
    for (const a of archives) {
      const file = path.join(cache, a.file);
      if (existsSync(file) && statSync(file).size === a.size && (await sha256(file)) === a.sha256) {
        done += a.size;
        continue;
      }
      const res = await fetch(`${RELEASES}/${BUILD}/${a.file}`, { redirect: "follow", signal });
      if (!res.ok || !res.body) throw new Error(o.words.download(res.status));
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
      let last = 0;
      body.on("data", (c: Buffer) => {
        done += c.length;
        if (Date.now() - last > 400) {
          last = Date.now();
          progress(done, total);
        }
      });
      await pipeline(body, createWriteStream(`${file}.part`));
      if ((await sha256(`${file}.part`)) !== a.sha256) {
        rmSync(`${file}.part`, { force: true });
        throw new Error(o.words.badHash(a.file));
      }
      rmSync(file, { force: true });
      cpSync(`${file}.part`, file);
      rmSync(`${file}.part`, { force: true });
    }
    progress(total, total);
    const out = folder(name);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    try {
      for (const a of archives) await unpack(path.join(cache, a.file), out);
      if (!existsSync(path.join(out, EXE))) throw new Error(o.words.noBuild());
      const listed = await run(path.join(out, EXE), ["--list-devices"], 60_000);
      const devices = devicesIn(listed);
      if (check && !devices.length) throw new Error(o.words.noDevice(listed.trim().split("\n").slice(-3).join(" ")));
      const i: Installed = { name, build: BUILD, devices };
      writeFileSync(path.join(out, "engine.json"), JSON.stringify(i));
      saveChoice({ use: name, failed: null });
      // The archives aren't needed once unpacked.
      await rm(cache, { recursive: true, force: true });
      return i;
    } catch (e) {
      rmSync(out, { recursive: true, force: true });
      throw e;
    }
  }

  /** Runs models on an installed engine, or on the bundled one (null). */
  function use(name: EngineName | null): void {
    if (name && !installed(name)) throw new Error(o.words.notInstalled());
    saveChoice({ use: name, failed: null });
  }

  /** The engine stopped while a model was loading: back to the bundled one, saying why. */
  function failed(name: EngineName, log: string): void {
    if (choice().use !== name) return;
    saveChoice({ use: null, failed: { name, log: log.slice(-2000), at: new Date().toISOString() } });
  }

  async function remove(name: EngineName): Promise<void> {
    const c = choice();
    if (c.use === name) saveChoice({ use: null, failed: null });
    await rm(folder(name), { recursive: true, force: true });
  }

  return { status, current, install, use, failed, remove };
}

/**
 * Unpacks an archive (bsdtar reads zips on macOS and Windows; Linux only gets .tar.gz) into `out`, flattening the one
 * top folder llama.cpp's Linux archives have and keeping links (the libraries' loader names).
 */
async function unpack(file: string, out: string): Promise<void> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "llama-engine-"));
  try {
    await promisify(execFile)("tar", ["-xf", file, "-C", tmp], { windowsHide: true });
    const top = readdirSync(tmp);
    const dir = top.length === 1 && statSync(path.join(tmp, top[0])).isDirectory() ? path.join(tmp, top[0]) : tmp;
    cpSync(dir, out, { recursive: true, verbatimSymlinks: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
