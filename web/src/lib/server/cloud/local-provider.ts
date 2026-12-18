import "server-only";

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ProviderError, type SandboxProvider, type SandboxSpec, type SandboxState } from "@/lib/cloud/provider";

/**
 * The `local` provider (docs/product/cloud-coding.md#providers): development only, refused in production
 * (providers.ts). It does what a real adapter does, on this machine: clones the public repository without
 * credentials into a temporary folder, checks out the commit, writes the invitation to a private file outside the
 * checkout and starts `ngtr cloud-worker` (NEURALGTR_CLOUD_LOCAL_WORKER, a built ngtr.cjs) with an empty environment.
 * Its own timer ends each sandbox at its expiry. Free: it quotes nothing.
 */

interface Box {
  dirs: string[];
  child: ChildProcess | null;
  timer: ReturnType<typeof setTimeout>;
}

const g = globalThis as unknown as { __neuralgtrLocalSandboxes?: Map<string, Box> };
const boxes = () => (g.__neuralgtrLocalSandboxes ??= new Map());

/** Only PATH and what's named: nothing of this server's environment (keys, database address) reaches git or the worker. */
const bare = (vars: Record<string, string>) => ({ PATH: process.env.PATH ?? "", ...vars }) as unknown as NodeJS.ProcessEnv;

const git = (args: string[], signal: AbortSignal) =>
  new Promise<void>((resolve, reject) =>
    execFile("git", args, { signal, timeout: 120_000, env: bare({ GIT_TERMINAL_PROMPT: "0", HOME: os.tmpdir() }) }, (err) =>
      err ? reject(new ProviderError("The repository couldn't be copied.")) : resolve(),
    ),
  );

export class LocalProvider implements SandboxProvider {
  readonly label = "This server (development)";
  private readonly worker: string;

  constructor(worker: string) {
    this.worker = worker;
  }

  async create(spec: SandboxSpec, signal: AbortSignal): Promise<void> {
    if (boxes().has(spec.id)) throw new ProviderError("That sandbox exists already.");
    const home = await mkdtemp(path.join(os.tmpdir(), "ngtr-cloud-"));
    const box: Box = { dirs: [home], child: null, timer: setTimeout(() => void this.delete(spec.id), Math.max(0, spec.expiresAt - Date.now())) };
    boxes().set(spec.id, box);
    try {
      const checkout = path.join(home, "checkout");
      await git(["clone", "--quiet", "--no-checkout", "--", spec.repo, checkout], signal);
      await git(["-C", checkout, "checkout", "--quiet", "--detach", spec.commit], signal);
      const invite = path.join(home, "invite");
      await writeFile(invite, spec.invite, { mode: 0o600 });
      const child = spawn(process.execPath, [this.worker, "cloud-worker", "--invite-file", invite, "--dir", checkout], {
        cwd: home,
        env: bare({ HOME: home }),
        stdio: ["ignore", "ignore", "inherit"],
      });
      box.child = child;
      child.on("exit", () => (box.child = null));
    } catch (e) {
      await this.delete(spec.id);
      throw e;
    }
  }

  async status(id: string): Promise<SandboxState> {
    return boxes().has(id) ? "running" : "gone";
  }

  async delete(id: string): Promise<void> {
    const box = boxes().get(id);
    if (!box) return;
    boxes().delete(id);
    clearTimeout(box.timer);
    box.child?.kill("SIGKILL");
    for (const d of box.dirs) await rm(d, { recursive: true, force: true });
  }

  quote(): number {
    return 0;
  }
}
