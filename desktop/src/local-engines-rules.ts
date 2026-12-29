/**
 * The optional GPU engines' rules (docs/product/local-models.md#faster-gpu-engines), pure so they can be tested as tables:
 * what `nvidia-smi` and Windows's display adapters say, which engine this computer would get, and whether an engine's
 * `--list-devices` shows the GPU. local-engines.ts downloads, checks and runs them.
 */

import pin from "../llama-server.json";

export type EngineName = "cuda-13" | "cuda-12" | "rocm";
export interface Archive {
  file: string;
  sha256: string;
  size: number;
}
interface EnginePin {
  gpu: "nvidia" | "amd";
  /** The oldest driver each system's build runs with (CUDA's minor-version compatibility). */
  minDriver?: Partial<Record<string, string>>;
  /** The oldest compute capability the build has code for. */
  minCompute?: number;
  archives: Partial<Record<string, Archive[]>>;
}

export const BUILD: string = pin.build;
export const ENGINES = pin.engines as Record<EngineName, EnginePin>;
/** In the order they are preferred. */
export const ENGINE_NAMES = Object.keys(ENGINES) as EngineName[];

export const engineNameOk = (n: unknown): n is EngineName => typeof n === "string" && ENGINE_NAMES.includes(n as EngineName);

/** The archives an engine is made of on this system and processor, or null when llama.cpp publishes none. */
export const archivesFor = (name: EngineName, platform: string, arch: string): Archive[] | null => ENGINES[name].archives[`${platform}-${arch}`] ?? null;

/** What this computer's GPUs are, as far as choosing an engine goes. */
export interface GpuInfo {
  nvidia: { name: string; driver: string; compute: number | null }[];
  amd: { name: string }[];
  /** ROCm's own libraries are installed (Linux: llama.cpp's ROCm build doesn't carry them). */
  rocm: boolean;
}

/** `nvidia-smi --query-gpu=name,driver_version,compute_cap --format=csv,noheader`, one GPU per line. */
export function parseNvidiaDrivers(out: string): GpuInfo["nvidia"] {
  return out
    .split(/\r?\n/)
    .map((l) => l.split(",").map((x) => x.trim()))
    .filter((p) => p.length >= 2 && p[0] && /^\d+(\.\d+)*$/.test(p[1]))
    .map(([name, driver, cap]) => ({ name, driver, compute: cap && /^\d+(\.\d+)?$/.test(cap) ? Number(cap) : null }));
}

/** Windows's display adapters, `Name|AdapterCompatibility` per line: the AMD ones. */
export function parseAdapters(out: string): GpuInfo["amd"] {
  return out
    .split(/\r?\n/)
    .map((l) => l.split("|").map((x) => x.trim()))
    .filter(([name, maker]) => name && /advanced micro devices|\bamd\b/i.test(maker ?? ""))
    .map(([name]) => ({ name }));
}

/** Dotted versions compared number by number: 580.88 ≥ 580.65.06. */
export function versionAtLeast(have: string, need: string): boolean {
  const a = have.split(".").map(Number);
  const b = need.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

export type Offer =
  | { engine: EngineName; gpu: string }
  /** No engine would help: no NVIDIA or AMD GPU, a Mac, or no official build for this system. */
  | { engine: null; reason: "none" }
  /** An NVIDIA GPU whose driver is older than every CUDA build needs. */
  | { engine: null; reason: "driver"; gpu: string; driver: string }
  /** An AMD GPU on Linux without ROCm installed. */
  | { engine: null; reason: "rocm"; gpu: string };

/** The engine this computer would get, or why none. CUDA 13 first, then CUDA 12 for older drivers and GPUs. */
export function pickEngine(gpu: GpuInfo, platform: string, arch: string): Offer {
  const card = gpu.nvidia[0];
  if (card) {
    let old = false;
    for (const name of ["cuda-13", "cuda-12"] as const) {
      const e = ENGINES[name];
      if (!archivesFor(name, platform, arch)) continue;
      const min = e.minDriver?.[platform];
      if (min && !versionAtLeast(card.driver, min)) {
        old = true;
        continue;
      }
      if (card.compute !== null && e.minCompute && card.compute < e.minCompute) continue;
      return { engine: name, gpu: card.name };
    }
    if (old) return { engine: null, reason: "driver", gpu: card.name, driver: card.driver };
  }
  const amd = gpu.amd[0];
  if (amd && archivesFor("rocm", platform, arch)) {
    if (platform === "linux" && !gpu.rocm) return { engine: null, reason: "rocm", gpu: amd.name };
    return { engine: "rocm", gpu: amd.name };
  }
  return { engine: null, reason: "none" };
}

/**
 * The GPUs an engine's `llama-server --list-devices` lists through CUDA or ROCm: a build that couldn't load its backend
 * lists only Vulkan or the CPU, or nothing.
 */
export function devicesIn(out: string): string[] {
  return [...out.matchAll(/^\s*(?:CUDA|ROCm|HIP)\d+:\s*(.+?)\s*(?:\(|$)/gm)].map((m) => m[1]);
}

/** What an installed engine wrote down when its check passed (`<engines>/<name>/engine.json`). */
export interface Installed {
  name: EngineName;
  build: string;
  devices: string[];
}
export function installedFrom(input: unknown): Installed | null {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (!engineNameOk(o.name) || typeof o.build !== "string" || !Array.isArray(o.devices)) return null;
  return { name: o.name, build: o.build, devices: o.devices.filter((d): d is string => typeof d === "string") };
}

/** Which engine runs models (`<engines>/use.json`): one by name or the bundled one, and the last one that failed. */
export interface Choice {
  use: EngineName | null;
  failed: { name: EngineName; log: string; at: string } | null;
}
export function choiceFrom(input: unknown): Choice {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const f = o.failed && typeof o.failed === "object" ? (o.failed as Record<string, unknown>) : null;
  return {
    use: engineNameOk(o.use) ? o.use : null,
    failed: f && engineNameOk(f.name) && typeof f.log === "string" && typeof f.at === "string" ? { name: f.name, log: f.log.slice(-2000), at: f.at } : null,
  };
}
