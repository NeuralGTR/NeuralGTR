"use client";

import { useSyncExternalStore } from "react";

/**
 * Calls from the page to NeuralGTR Desktop's main process (desktop/src/preload.cts): NeuralGTR Code's
 * projects and tools, and local models. Only inside the desktop app; `desktopBridge()` is null in a
 * browser. The main process checks every call itself (docs/product/desktop.md#security).
 */

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

interface Bridge {
  platform: string;
  call?: (channel: string, arg?: unknown) => Promise<Result<unknown>>;
  on?: (channel: string, fn: (data: unknown) => void) => () => void;
}

export function desktopBridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { neuralgtrDesktop?: Bridge }).neuralgtrDesktop;
  return b && typeof b.call === "function" ? b : null;
}

const noop = () => () => {};

/** True in a NeuralGTR Desktop window that has the bridge (false on the server, in a browser and in older builds). */
export function useDesktopBridge(): boolean {
  return useSyncExternalStore(
    noop,
    () => !!desktopBridge(),
    () => false,
  );
}

/** Calls the main process; throws its error message. */
export async function desktopCall<T>(channel: string, arg?: unknown): Promise<T> {
  const b = desktopBridge();
  if (!b?.call) throw new Error("This needs NeuralGTR Desktop.");
  const r = (await b.call(channel, arg)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export function onDesktopEvent(channel: string, fn: (data: unknown) => void): () => void {
  return desktopBridge()?.on?.(channel, fn) ?? (() => {});
}

export interface CodeProject {
  id: string;
  name: string;
  root: string;
  network: boolean;
  addedAt: number;
  /** Started without a folder: lives in ~/NeuralGTR Code (docs/product/desktop.md#starting-without-a-folder). */
  scratch?: boolean;
  /** true: the user turned the sandbox on for this project's commands; off by default (docs/product/desktop.md#turning-the-sandbox-on-or-off). */
  sandbox?: boolean;
  /**
   * A Code session's own git worktree of the project with this id (docs/product/desktop.md#worktrees): a checkout in
   * ~/NeuralGTR Code/.worktrees on `branch`, merged back into `baseBranch`. Not listed as a project of its own.
   */
  worktreeOf?: string;
  branch?: string;
  baseBranch?: string;
}

export interface EditResult {
  path: string;
  before: string;
  after: string;
}

export interface ToolRunResult {
  output: string;
  edit?: EditResult;
  exitCode?: number;
  /** take_screenshot: the screen as a data URL, sent to the model as an image. */
  image?: string;
}
