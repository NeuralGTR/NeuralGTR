import "server-only";

import { ModalClient, NotFoundError, OutboundPolicy, OutboundRoute, type App, type Image } from "modal";

import { decodeInvitation } from "@/lib/cloud/protocol";
import { ProviderError, type SandboxProvider, type SandboxSpec, type SandboxState } from "@/lib/cloud/provider";

/**
 * The `modal` provider (docs/product/cloud-coding.md#modal): each run is a Modal Sandbox named by its run id in the
 * app `neuralgtr-cloud`. The image is Node with git, bubblewrap (the worker's command sandbox) and the pinned `@neuralgtr/ngtr` (NEURALGTR_CLOUD_WORKER_VERSION,
 * a release that has `ngtr cloud-worker`). The invitation reaches it as a Modal Secret made for that run alone, which
 * the start script writes to a private file and drops from its environment before the worker starts. Modal ends the
 * sandbox at the run's expiry itself (`timeoutMs`), whatever this server does, and its network reaches only the
 * repository's host (for the clone) and the relay. Credentials: MODAL_TOKEN_ID and MODAL_TOKEN_SECRET.
 */

export const MODAL_APP = "neuralgtr-cloud";

/** Hard limits of each sandbox: what the quote is worked out from. */
export const CPU_LIMIT = 1;
export const MEMORY_LIMIT_MIB = 1024;

/**
 * What each sandbox asks for and may grow to. Modal refuses a limit without a request; the worker mostly waits on the
 * relay, so it asks for little and is billed on what it uses, never above the limits.
 */
export const RESOURCES = { cpu: 0.25, cpuLimit: CPU_LIMIT, memoryMiB: 512, memoryLimitMiB: MEMORY_LIMIT_MIB } as const;

/**
 * Modal's Sandbox prices in millionths of a dollar (`modal billing rates`, 2026-12-19): $0.1419 per core-hour and
 * $0.024 per GiB-hour, billed on the larger of the request and what is used, so a sandbox at its limits costs at most
 * this an hour.
 */
export const HOUR_MICROS = Math.ceil(CPU_LIMIT * 141_900 + (MEMORY_LIMIT_MIB / 1024) * 24_000);

/**
 * Runs in the sandbox as `sh -c SCRIPT sh <repo> <commit>`: the repository and commit are arguments, never part of
 * the script's text. `set -eu` stops at the first failure, so the worker never starts on a half-made checkout.
 */
export const START_SCRIPT = [
  "set -eu",
  "umask 077",
  'printf %s "$NGTR_INVITE" > /tmp/invite',
  "unset NGTR_INVITE",
  'GIT_TERMINAL_PROMPT=0 git clone --quiet --no-checkout -- "$1" /work/checkout',
  'git -C /work/checkout checkout --quiet --detach "$2"',
  "exec ngtr cloud-worker --invite-file /tmp/invite --dir /work/checkout",
].join("\n");

/** What the sandbox is made with, worked out from the spec alone (tested). */
export function sandboxPlan(spec: SandboxSpec, now: number): { command: string[]; hosts: string[]; timeoutMs: number } {
  const invite = decodeInvitation(spec.invite);
  if (!invite) throw new ProviderError("The run's invitation isn't valid.");
  const hosts = [...new Set([new URL(spec.repo).hostname, new URL(invite.origin).hostname])];
  // Modal ends the sandbox on its own at this time; a run already past it gets no sandbox.
  const timeoutMs = spec.expiresAt - now;
  if (timeoutMs < 60_000) throw new ProviderError("The run expires too soon to start.");
  return { command: ["sh", "-c", START_SCRIPT, "sh", spec.repo, spec.commit], hosts, timeoutMs };
}

export class ModalProvider implements SandboxProvider {
  readonly label = "Modal";
  private readonly version: string;
  private client: ModalClient | null = null;
  private app: Promise<App> | null = null;
  private image: Image | null = null;

  constructor(version: string) {
    this.version = version;
  }

  private modal(): ModalClient {
    return (this.client ??= new ModalClient());
  }

  private appOf(): Promise<App> {
    this.app ??= this.modal().apps.fromName(MODAL_APP, { createIfMissing: true });
    // A failed lookup is asked again next time rather than kept.
    this.app.catch(() => (this.app = null));
    return this.app;
  }

  private imageOf(): Image {
    return (this.image ??= this.modal()
      .images.fromRegistry("node:24-slim")
      .dockerfileCommands([
        "RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates bubblewrap && rm -rf /var/lib/apt/lists/*",
        `RUN npm install --global --no-fund --no-audit @neuralgtr/ngtr@${this.version}`,
      ]));
  }

  async create(spec: SandboxSpec, signal: AbortSignal): Promise<void> {
    const plan = sandboxPlan(spec, Date.now());
    const modal = this.modal();
    signal.throwIfAborted();
    const app = await this.appOf();
    const secret = await modal.secrets.fromObject({ NGTR_INVITE: spec.invite });
    signal.throwIfAborted();
    await modal.sandboxes.create(app, this.imageOf(), {
      name: spec.id,
      tags: { neuralgtr: "cloud-run" },
      command: plan.command,
      secrets: [secret],
      timeoutMs: plan.timeoutMs,
      ...RESOURCES,
      outboundPolicy: new OutboundPolicy({ routes: [OutboundRoute.tls({ domains: plan.hosts }), OutboundRoute.any().block()] }),
    });
  }

  async status(id: string): Promise<SandboxState> {
    try {
      const sb = await this.modal().sandboxes.fromName(MODAL_APP, id);
      return (await sb.poll()) === null ? "running" : "gone";
    } catch (e) {
      if (e instanceof NotFoundError) return "gone";
      throw new ProviderError("Modal didn't answer.");
    }
  }

  async delete(id: string): Promise<void> {
    try {
      const sb = await this.modal().sandboxes.fromName(MODAL_APP, id);
      await sb.terminate();
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw new ProviderError("Modal didn't remove the sandbox.");
    }
  }

  quote(ms: number): number {
    return Math.ceil((Math.max(0, ms) / 3_600_000) * HOUR_MICROS);
  }
}
