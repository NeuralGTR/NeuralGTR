import { describe, expect, it } from "vitest";

import type { EnginesStatus, LocalModel, LocalStatus, Suggestion } from "./local-models";
import { SETUP_IDLE, setupPlan, transition, type SetupEvent, type SetupPlan, type SetupState } from "./local-setup-machine";

const fit = { level: "fits" as const, need: 2, memory: 16, gpu: true, diskShort: false };
const sug = (repo: string, rank: number, top = false): Suggestion => ({ repo, name: repo, quant: "Q4_K_M", size: 5e9, fit, recommended: true, score: null, top, rank, added: "2026-12-10" });
const model = (id: string, embed = false): LocalModel => ({ id, name: id, path: `/m/${id}`, size: 1, managed: true, engine: "llama", context: 32_768, offered: true, jobs: [embed ? "embed" : "chat"], drafts: null, images: null, fit, running: null });
const engines = (installed: boolean, outdated = false): EnginesStatus => ({
  offer: { engine: "cuda-13", gpu: "RTX 5090" },
  using: null,
  failed: null,
  engines: [{ name: "cuda-13", gpu: "nvidia", size: 7e8, installed, outdated, devices: [] }],
});
const status = (over: Partial<LocalStatus> = {}): LocalStatus => ({
  server: "/app/llama/llama-server",
  hardware: { platform: "linux", arch: "x64", memory: 64e9, cpus: 16, gpu: { name: "RTX 5090", vram: 32e9, unified: false }, freeDisk: 500e9 },
  gateway: null,
  models: [],
  found: [],
  mlx: { available: false, installed: false, outdated: false },
  engines: null,
  cache: { gb: 0, size: 0 }, settings: { idleMinutes: 30, loadWhen: "open", loadIn: "both", context: 0, speakWith: null, speakVoice: null, listenWith: null },
  folder: { path: "/models", custom: false },
  suggestions: [sug("small", 1), sug("best", 5, true)],
  better: null,
  catalogUpdated: "2026-12-20",
  download: { status: "idle" },
  ...over,
});

describe("setupPlan", () => {
  it.each<[string, LocalStatus | null, string[], Pick<SetupPlan, "kind" | "engine"> & { repo: string } | null]>([
    ["the top pick when there is no model to chat with", status(), [], { kind: "first", repo: "best", engine: null }],
    ["the top pick when the only model here is an embedding model", status({ models: [model("embed", true)] }), [], { kind: "first", repo: "best", engine: null }],
    ["the faster engine first when this computer would get one", status({ engines: engines(false) }), [], { kind: "first", repo: "best", engine: "cuda-13" }],
    ["an engine that needs its update", status({ engines: engines(true, true) }), [], { kind: "first", repo: "best", engine: "cuda-13" }],
    ["no engine step when it is installed and current", status({ engines: engines(true) }), [], { kind: "first", repo: "best", engine: null }],
    ["a better model when one beats the models here", status({ models: [model("old")], better: sug("newer", 9) }), [], { kind: "better", repo: "newer", engine: null }],
    ["nothing when the models here are the best that fit", status({ models: [model("old")] }), [], null],
    ["nothing for a better model the user said Not now to", status({ models: [model("old")], better: sug("newer", 9) }), ["newer"], null],
    ["nothing without llama-server", status({ server: null }), [], null],
    ["nothing while a download runs", status({ download: { status: "preparing", id: 1, label: "x" } }), [], null],
    ["nothing when no model fits", status({ suggestions: [] }), [], null],
    ["nothing outside the desktop app", null, [], null],
  ])("plans %s", (_name, s, dismissed, want) => {
    const plan = setupPlan(s, dismissed);
    expect(plan && { kind: plan.kind, repo: plan.model.repo, engine: plan.engine }).toEqual(want);
  });
});

describe("the setup's lifecycle", () => {
  const plan: SetupPlan = { kind: "first", model: sug("best", 5, true), engine: "cuda-13" };
  const run = (events: SetupEvent[], from: SetupState = SETUP_IDLE) => events.reduce(transition, from);

  it("goes through each step to done", () => {
    const s = run([{ type: "start", attempt: 1, plan }, { type: "step", attempt: 1, step: "download" }, { type: "step", attempt: 1, step: "start" }, { type: "step", attempt: 1, step: "speed" }]);
    expect(s).toMatchObject({ status: "working", step: "speed" });
    expect(run([{ type: "done", attempt: 1, speed: { read: 900, write: 60 } }], s)).toMatchObject({ status: "done", speed: { read: 900, write: 60 } });
  });

  it("starts with the download when there is no engine to get", () => {
    expect(run([{ type: "start", attempt: 1, plan: { ...plan, engine: null } }])).toMatchObject({ step: "download" });
  });

  it("says which step failed, and can be tried again", () => {
    const failed = run([{ type: "start", attempt: 1, plan }, { type: "step", attempt: 1, step: "download" }, { type: "failed", attempt: 1, error: "offline" }]);
    expect(failed).toMatchObject({ status: "failed", step: "download", error: "offline" });
    expect(run([{ type: "start", attempt: 2, plan }], failed)).toMatchObject({ status: "working", attempt: 2 });
  });

  it("goes back to idle when the download is cancelled", () => {
    expect(run([{ type: "start", attempt: 1, plan }, { type: "cancelled", attempt: 1 }])).toBe(SETUP_IDLE);
  });

  it("ignores a second start while one runs, and a stale attempt's results", () => {
    const s = run([{ type: "start", attempt: 2, plan }]);
    expect(transition(s, { type: "start", attempt: 3, plan })).toBe(s);
    for (const e of [{ type: "step", attempt: 1, step: "speed" }, { type: "done", attempt: 1, speed: null }, { type: "failed", attempt: 1, error: "x" }, { type: "cancelled", attempt: 1 }] as SetupEvent[])
      expect(transition(s, e)).toBe(s);
  });

  it("closes only what has ended", () => {
    const working = run([{ type: "start", attempt: 1, plan }]);
    expect(transition(working, { type: "dismiss" })).toBe(working);
    expect(run([{ type: "done", attempt: 1, speed: null }, { type: "dismiss" }], working)).toBe(SETUP_IDLE);
  });
});
