/**
 * What every cloud-coding sandbox provider implements (docs/product/cloud-coding.md#providers). The broker
 * (lib/server/cloud/broker.ts) is the only caller; it names each sandbox by its own run id, so a delete after a crash
 * needs nothing but that id. No provider names or prices here: those belong to each adapter.
 */

export interface SandboxSpec {
  /** The broker's run id: the sandbox's name at the provider, and what `status` and `delete` take. */
  id: string;
  /** A public repository's https address. The sandbox clones it without credentials. */
  repo: string;
  /** The full commit id to check out. */
  commit: string;
  /** When the provider itself ends the sandbox (ms since the epoch), even if nobody calls `delete`. */
  expiresAt: number;
  /** The worker's one-use invitation (lib/cloud/protocol.ts), passed through a launch-secret channel only. */
  invite: string;
}

export type SandboxState = "starting" | "running" | "gone";

export interface SandboxProvider {
  /** The provider's name as the screen shows it. */
  readonly label: string;
  /**
   * Makes the sandbox and starts the worker in it. A create that throws may still have made one: the broker deletes
   * by id after any failure. `signal` aborts a slow create.
   */
  create(spec: SandboxSpec, signal: AbortSignal): Promise<void>;
  /** Where the sandbox is; `gone` for one deleted, expired or never made. Throws when the provider can't be asked. */
  status(id: string): Promise<SandboxState>;
  /** Removes the sandbox. Deleting one that's already gone is not an error. */
  delete(id: string): Promise<void>;
  /** The most a sandbox running this long costs, in millionths of a US dollar. */
  quote(ms: number): number;
}

/** A provider's call that didn't work, with words the screen can show. */
export class ProviderError extends Error {}
