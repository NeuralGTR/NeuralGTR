"use client";

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { deviceConnections, setDeviceConnections } from "@/lib/models/device-providers";
import type { DeviceConnection } from "@/lib/models/providers";

/**
 * Local models in NeuralGTR Desktop (docs/product/desktop.md#local-models): GGUF files that llama-server runs
 * on this computer, on loopback. A running model shows up in the picker as one of this device's own
 * connections ("This Mac: name"), so chats and Code use it like any other provider and nothing leaves
 * the computer. The connection is added when the model starts and removed when it stops.
 */

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  managed: boolean;
  running: { port: number; ready: boolean; url: string } | null;
}

export interface LocalStatus {
  /** llama-server's path, or null when it isn't installed. */
  server: string | null;
  models: LocalModel[];
  downloading: string[];
}

/**
 * One-click models for Settings → Models → On this computer (docs/product/desktop.md#local-models): open
 * (Apache-2.0) Qwen models at Q4_K_M, by how much memory the computer has. Links checked 2026-11-29; the desktop
 * app still only downloads .gguf files from Hugging Face (local-rules.ts).
 */
export const RECOMMENDED_MODELS = [
  {
    name: "Qwen3 4B Instruct",
    file: "Qwen3-4B-Instruct-2507-Q4_K_M",
    note: "Fast, for any computer with 8 GB of memory",
    size: 2_497_281_120,
    url: "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
  },
  {
    name: "Qwen3 14B",
    file: "Qwen3-14B-Q4_K_M",
    note: "Smarter, for 16 GB of memory",
    size: 9_001_753_984,
    url: "https://huggingface.co/unsloth/Qwen3-14B-GGUF/resolve/main/Qwen3-14B-Q4_K_M.gguf",
  },
  {
    name: "Qwen3 30B A3B Instruct",
    file: "Qwen3-30B-A3B-Instruct-2507-Q4_K_M",
    note: "The best of the three, for 32 GB of memory",
    size: 18_556_686_752,
    url: "https://huggingface.co/unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF/resolve/main/Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf",
  },
] as const;

export const LOCAL_PREFIX = "local";

/** A stable connection id for a local model (providers.ts wants 6-20 lowercase letters and digits). */
export function localConnectionId(modelId: string): string {
  let h = 2166136261;
  for (const ch of modelId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${LOCAL_PREFIX}${h.toString(36)}`;
}

export const localLabel = (platform: string, name: string) => `${platform === "darwin" ? "This Mac" : "This computer"}: ${name}`.slice(0, 40);

/** This device's connections with the local ones matching what is running now. */
export function withLocalConnections(list: DeviceConnection[], models: LocalModel[], platform: string): DeviceConnection[] {
  const own = new Set(models.map((m) => localConnectionId(m.id)));
  const others = list.filter((c) => !(c.id.startsWith(LOCAL_PREFIX) && c.kind === "custom" && (own.has(c.id) || /^This (Mac|computer): /.test(c.label))));
  const local: DeviceConnection[] = models
    .filter((m) => m.running?.ready)
    .map((m) => ({
      id: localConnectionId(m.id),
      kind: "custom",
      label: localLabel(platform, m.name),
      baseUrl: m.running!.url,
      models: [m.id],
      key: "",
    }));
  return [...others, ...local];
}

const same = (a: DeviceConnection[], b: DeviceConnection[]) => JSON.stringify(a) === JSON.stringify(b);

/** Brings this device's connections in line with the running local models. */
export async function syncLocalModels(): Promise<LocalStatus | null> {
  const b = desktopBridge();
  if (!b) return null;
  const status = await desktopCall<LocalStatus>("local-models:status");
  const cur = deviceConnections();
  const next = withLocalConnections(cur, status.models, b.platform);
  if (!same(cur, next)) setDeviceConnections(next);
  return status;
}

/** Keeps the connections in sync while the page is open; returns the unsubscribe. */
export function watchLocalModels(onStatus?: (s: LocalStatus) => void): () => void {
  if (!desktopBridge()) return () => {};
  const run = () =>
    void syncLocalModels().then(
      (s) => s && onStatus?.(s),
      () => undefined,
    );
  run();
  return onDesktopEvent("local-models:changed", run);
}
