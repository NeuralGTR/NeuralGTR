/** Which GPU engine a computer is offered, and how its tools' output is read (docs/product/local-models.md#faster-gpu-engines). */

import { describe, expect, it } from "vitest";

import { BUILD, ENGINES, ENGINE_NAMES, choiceFrom, devicesIn, parseAdapters, parseNvidiaDrivers, pickEngine, versionAtLeast, type GpuInfo } from "./local-engines-rules";

const none: GpuInfo = { nvidia: [], amd: [], rocm: false };
const nv = (driver: string, compute: number | null): GpuInfo => ({ ...none, nvidia: [{ name: "RTX", driver, compute }] });

describe("the engine a computer is offered", () => {
  it.each<[string, GpuInfo, string, string, ReturnType<typeof pickEngine>]>([
    ["a new NVIDIA driver and GPU on Linux", nv("580.95.05", 8.9), "linux", "x64", { engine: "cuda-13", gpu: "RTX" }],
    ["the same on Windows", nv("581.15", 8.9), "win32", "x64", { engine: "cuda-13", gpu: "RTX" }],
    ["Windows on Arm", nv("581.15", 8.9), "win32", "arm64", { engine: "cuda-13", gpu: "RTX" }],
    ["a driver too old for CUDA 13", nv("550.54.14", 8.9), "linux", "x64", { engine: "cuda-12", gpu: "RTX" }],
    ["a GPU too old for CUDA 13 (Pascal)", nv("580.95.05", 6.1), "linux", "x64", { engine: "cuda-12", gpu: "RTX" }],
    ["an unknown compute capability", nv("580.95.05", null), "linux", "x64", { engine: "cuda-13", gpu: "RTX" }],
    ["a driver too old for both", nv("470.256.02", 7.5), "linux", "x64", { engine: null, reason: "driver", gpu: "RTX", driver: "470.256.02" }],
    ["an old driver on Linux arm64, where only CUDA 13 is built", nv("550.54", 8.7), "linux", "arm64", { engine: null, reason: "driver", gpu: "RTX", driver: "550.54" }],
    ["a GPU older than any build", nv("580.95.05", 3.5), "linux", "x64", { engine: null, reason: "none" }],
    ["AMD on Linux with ROCm", { ...none, amd: [{ name: "AMD GPU" }], rocm: true }, "linux", "x64", { engine: "rocm", gpu: "AMD GPU" }],
    ["AMD on Linux without ROCm", { ...none, amd: [{ name: "AMD GPU" }] }, "linux", "x64", { engine: null, reason: "rocm", gpu: "AMD GPU" }],
    ["AMD on Windows", { ...none, amd: [{ name: "Radeon RX 7900" }] }, "win32", "x64", { engine: "rocm", gpu: "Radeon RX 7900" }],
    ["AMD on Linux arm64, with no build", { ...none, amd: [{ name: "AMD GPU" }], rocm: true }, "linux", "arm64", { engine: null, reason: "none" }],
    ["a Mac", none, "darwin", "arm64", { engine: null, reason: "none" }],
    ["no GPU", none, "linux", "x64", { engine: null, reason: "none" }],
  ])("%s", (_name, gpu, platform, arch, want) => expect(pickEngine(gpu, platform, arch)).toEqual(want));
});

describe("reading the tools", () => {
  it("reads nvidia-smi's drivers and compute capabilities", () => {
    expect(parseNvidiaDrivers("NVIDIA GeForce RTX 4090, 580.95.05, 8.9\nTesla P40, 550.54.14, 6.1\n")).toEqual([
      { name: "NVIDIA GeForce RTX 4090", driver: "580.95.05", compute: 8.9 },
      { name: "Tesla P40", driver: "550.54.14", compute: 6.1 },
    ]);
    expect(parseNvidiaDrivers("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.")).toEqual([]);
    expect(parseNvidiaDrivers("")).toEqual([]);
  });

  it("finds AMD adapters on Windows", () => {
    expect(parseAdapters("AMD Radeon RX 7900 XTX|Advanced Micro Devices, Inc.\nIntel(R) UHD Graphics|Intel Corporation\n")).toEqual([{ name: "AMD Radeon RX 7900 XTX" }]);
  });

  it.each([
    ["580.95.05", "580.65.06", true],
    ["580.88", "580.88", true],
    ["580.82", "580.88", false],
    ["528.33", "525.60.13", true],
    ["9.0", "10.0", false],
  ])("%s ≥ %s is %s", (a, b, want) => expect(versionAtLeast(a, b)).toBe(want));

  it("counts only CUDA and ROCm devices", () => {
    expect(devicesIn("Available devices:\n  CUDA0: NVIDIA GeForce RTX 4090 (24210 MiB, 23000 MiB free)\n")).toEqual(["NVIDIA GeForce RTX 4090"]);
    expect(devicesIn("Available devices:\n  ROCm0: AMD Radeon RX 7900 XTX (24560 MiB, 24000 MiB free)\n")).toEqual(["AMD Radeon RX 7900 XTX"]);
    expect(devicesIn("Available devices:\n  Vulkan0: NVIDIA GeForce RTX 4090 (24210 MiB)\n")).toEqual([]);
    expect(devicesIn("ggml_cuda_init: failed to initialize CUDA: no CUDA-capable device is detected\nAvailable devices:\n")).toEqual([]);
  });

  it("reads which engine is chosen, and nothing it doesn't know", () => {
    expect(choiceFrom({ use: "cuda-13" })).toEqual({ use: "cuda-13", failed: null });
    expect(choiceFrom({ use: "../../bin/sh" })).toEqual({ use: null, failed: null });
    expect(choiceFrom(null)).toEqual({ use: null, failed: null });
  });
});

describe("the pins", () => {
  it("name every archive of this build with its SHA-256 and size, from llama.cpp's own release", () => {
    for (const name of ENGINE_NAMES)
      for (const [where, list] of Object.entries(ENGINES[name].archives)) {
        expect(where).toMatch(/^(linux|win32)-(x64|arm64)$/);
        for (const a of list!) {
          expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
          expect(a.size).toBeGreaterThan(1e7);
          expect(a.file).toMatch(/^(cudart-)?llama-/);
          if (a.file.startsWith("llama-")) expect(a.file).toContain(BUILD);
        }
      }
  });
});
