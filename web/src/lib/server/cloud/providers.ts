import "server-only";

import { FakeProvider } from "@/lib/cloud/fake-provider";
import type { SandboxProvider } from "@/lib/cloud/provider";

import { LocalProvider } from "./local-provider";
import { ModalProvider } from "./modal-provider";

/**
 * Which sandbox provider this server uses (docs/product/cloud-coding.md#turning-it-on): NEURALGTR_CLOUD_PROVIDER names
 * an adapter. `modal` (Modal Sandboxes, modal-provider.ts) needs MODAL_TOKEN_ID, MODAL_TOKEN_SECRET and
 * NEURALGTR_CLOUD_WORKER_VERSION; without them it isn't offered. `fake` (sandboxes that only exist in memory, nothing ever joins) and `local`
 * (the worker on this machine, NEURALGTR_CLOUD_LOCAL_WORKER) are for development and refused in production. One
 * instance per process, since a provider may keep state about its sandboxes.
 */

const g = globalThis as unknown as { __neuralgtrCloudProvider?: { name: string; provider: SandboxProvider } };

export function cloudProvider(): { name: string; provider: SandboxProvider } | null {
  const name = process.env.NEURALGTR_CLOUD_PROVIDER?.trim() ?? "";
  if (g.__neuralgtrCloudProvider?.name === name) return g.__neuralgtrCloudProvider;
  const dev = process.env.NODE_ENV !== "production";
  let provider: SandboxProvider | null = null;
  if (name === "fake" && dev) provider = new FakeProvider();
  const worker = process.env.NEURALGTR_CLOUD_LOCAL_WORKER?.trim();
  if (name === "local" && dev && worker) provider = new LocalProvider(worker);
  const version = process.env.NEURALGTR_CLOUD_WORKER_VERSION?.trim();
  const modalKeys = !!process.env.MODAL_TOKEN_ID?.trim() && !!process.env.MODAL_TOKEN_SECRET?.trim();
  if (name === "modal" && modalKeys && version && /^\d+\.\d+\.\d+$/.test(version)) provider = new ModalProvider(version);
  if (!provider) return null;
  g.__neuralgtrCloudProvider = { name, provider };
  return g.__neuralgtrCloudProvider;
}
