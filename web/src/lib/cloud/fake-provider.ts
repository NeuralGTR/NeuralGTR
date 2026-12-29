/**
 * A sandbox provider that keeps its sandboxes in memory, for tests (docs/product/cloud-coding.md#providers). It
 * behaves the way a real adapter must: each sandbox ends at its expiry by the fake's own timer, whether or not anyone
 * calls `delete`, and deleting twice is fine. `fault` makes the next call of a kind fail, hang until aborted, or (for
 * create) make the sandbox and then fail, as a provider whose reply was lost would. `onCreate` stands in for the
 * sandbox booting: it gets the spec, so a test can start a worker with the invitation.
 */

import { ProviderError, type SandboxProvider, type SandboxSpec, type SandboxState } from "./provider";

export type FakeFault = "fail" | "hang" | "halfway";
type Call = "create" | "status" | "delete";

export class FakeProvider implements SandboxProvider {
  readonly label = "Test provider";
  /** Millionths of a dollar per minute the fake quotes. */
  readonly perMinute: number;
  onCreate: ((spec: SandboxSpec) => void) | null = null;
  /** Called when a sandbox ends (deleted or expired), with its id. */
  onEnd: ((id: string) => void) | null = null;
  private readonly boxes = new Map<string, { spec: SandboxSpec; timer: ReturnType<typeof setTimeout> }>();
  private readonly faults = new Map<Call, { how: FakeFault; times: number }>();

  constructor(perMinute = 300) {
    this.perMinute = perMinute;
  }

  /** The next `times` calls of this kind go wrong this way. */
  fault(call: Call, how: FakeFault, times = 1) {
    this.faults.set(call, { how, times });
  }

  /** The ids of the sandboxes that exist now. */
  alive(): string[] {
    return [...this.boxes.keys()];
  }

  /** The spec a sandbox was made with (its invitation included), or null. */
  spec(id: string): SandboxSpec | null {
    return this.boxes.get(id)?.spec ?? null;
  }

  private async misbehave(call: Call, signal?: AbortSignal): Promise<FakeFault | null> {
    const f = this.faults.get(call);
    if (!f) return null;
    if (--f.times <= 0) this.faults.delete(call);
    const how = f.how;
    if (how === "fail") throw new ProviderError(`The test provider's ${call} failed.`);
    if (how === "hang")
      await new Promise<never>((_, reject) => {
        if (signal?.aborted) return reject(new ProviderError("aborted"));
        signal?.addEventListener("abort", () => reject(new ProviderError("aborted")), { once: true });
      });
    return how;
  }

  async create(spec: SandboxSpec, signal: AbortSignal): Promise<void> {
    const how = await this.misbehave("create", signal);
    if (this.boxes.has(spec.id)) throw new ProviderError("That sandbox exists already.");
    const timer = setTimeout(() => this.end(spec.id), Math.max(0, spec.expiresAt - Date.now()));
    this.boxes.set(spec.id, { spec, timer });
    if (how === "halfway") throw new ProviderError("The test provider made the sandbox but didn't answer.");
    this.onCreate?.(spec);
  }

  async status(id: string): Promise<SandboxState> {
    await this.misbehave("status");
    return this.boxes.has(id) ? "running" : "gone";
  }

  async delete(id: string): Promise<void> {
    await this.misbehave("delete");
    this.end(id);
  }

  quote(ms: number): number {
    return Math.ceil(ms / 60_000) * this.perMinute;
  }

  private end(id: string) {
    const box = this.boxes.get(id);
    if (!box) return;
    clearTimeout(box.timer);
    this.boxes.delete(id);
    this.onEnd?.(id);
  }
}
