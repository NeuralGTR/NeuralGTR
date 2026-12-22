"use client";

import { useSyncExternalStore } from "react";

import type { McpAppRef } from "@/lib/tools/mcp-apps";

/**
 * Calls from the page to NeuralGTR Desktop's main process (desktop/src/preload.cts): NeuralGTR Code's
 * projects and tools, and local models. Only inside the desktop app; `desktopBridge()` is null in a
 * browser. The main process checks every call itself (docs/product/desktop.md#security).
 */

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface Bridge {
  platform: string;
  /** What this window is: chats and Code, or Code sessions only (docs/product/desktop.md#windows). */
  window?: "main" | "code";
  /** The Language setting as the page loaded (null for Automatic; desktop/src/app-locale.ts). */
  language?: string | null;
  call?: (channel: string, arg?: unknown) => Promise<Result<unknown>>;
  on?: (channel: string, fn: (data: unknown) => void) => () => void;
  dropFolders?: (files: File[]) => Promise<Result<unknown>>;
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

/** A folder the Code folders dialog gathered; the main process keeps its path, the page sends back only `id`. */
export interface PickedFolder {
  id: string;
  name: string;
  path: string;
}

/** Folders the user dropped on the page, handed to the main process (only real dropped files have a path). */
export async function desktopDropFolders(files: File[]): Promise<PickedFolder[]> {
  const b = desktopBridge();
  if (!b?.dropFolders) throw new Error("This needs NeuralGTR Desktop.");
  const r = (await b.dropFolders(files)) as Result<PickedFolder[]>;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export function onDesktopEvent(channel: string, fn: (data: unknown) => void): () => void {
  return desktopBridge()?.on?.(channel, fn) ?? (() => {});
}

// ---- Code's calls: this computer, or a paired one (docs/product/remote.md) ----

/** A paired computer's Code, when this browser works in it (lib/pairing/remote-bridge.ts); null otherwise. */
let remote: Bridge | null = null;
const remoteListeners = new Set<() => void>();

export function setRemoteBridge(b: Bridge | null): void {
  if (b === remote) return;
  remote = b;
  remoteListeners.forEach((fn) => fn());
}

/** Where NeuralGTR Code's calls go: a paired computer this browser works in, else this desktop app, else null. */
export const codeBridge = (): Bridge | null => remote ?? desktopBridge();
export const isRemoteCode = (): boolean => remote !== null;

const onRemote = (fn: () => void) => {
  remoteListeners.add(fn);
  return () => remoteListeners.delete(fn);
};

/** True when the Code workspace can run here: in NeuralGTR Desktop, or connected to a paired computer. */
export function useCodeBridge(): boolean {
  return useSyncExternalStore(
    onRemote,
    () => !!codeBridge(),
    () => false,
  );
}

/** True while this page works in a paired computer's Code (desktop-only controls are hidden then). */
export function useRemoteCode(): boolean {
  return useSyncExternalStore(onRemote, isRemoteCode, () => false);
}

/** Calls Code on this computer or the paired one; throws its error message. */
export async function codeCall<T>(channel: string, arg?: unknown): Promise<T> {
  const b = codeBridge();
  if (!b?.call) throw new Error("This needs NeuralGTR Desktop.");
  const r = (await b.call(channel, arg)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export function onCodeEvent(channel: string, fn: (data: unknown) => void): () => void {
  return codeBridge()?.on?.(channel, fn) ?? (() => {});
}

export interface CodeProject {
  id: string;
  name: string;
  root: string;
  /** More folders the project works in, by full path (docs/product/code.md#projects-with-several-folders). */
  folders?: string[];
  network: boolean;
  addedAt: number;
  /** Started without a folder: lives in ~/NeuralGTR Code (docs/product/code.md#starting-without-a-folder). */
  scratch?: boolean;
  /** true: the user turned the sandbox on for this project's commands; off by default (docs/product/code.md#turning-the-sandbox-on-or-off). */
  sandbox?: boolean;
  /**
   * A Code session's own git worktree of the project with this id (docs/product/code.md#worktrees): a checkout in
   * ~/NeuralGTR Code/.worktrees on `branch`, merged back into `baseBranch`. Not listed as a project of its own.
   */
  worktreeOf?: string;
  branch?: string;
  baseBranch?: string;
  /** Its folders that aren't there any more (moved, renamed or deleted), main folder first; found again with
   * `code:relocate-folder` (docs/product/code.md#when-a-folder-moves). */
  missing?: string[];
}

export interface EditResult {
  path: string;
  before: string;
  after: string;
}

export interface ToolRunResult {
  output: string;
  edit?: EditResult;
  /** Every file the call changed when it changed several (apply_patch); `edit` is the first. */
  edits?: EditResult[];
  exitCode?: number;
  /** take_screenshot: the screen as a data URL, sent to the model as an image. */
  image?: string;
  /** show_artifact: the file it shared, kept in the session for the user to open (docs/product/code.md#artifacts). */
  /** An MCP server's page for this result (docs/product/code.md#mcp-apps), for the window only. */
  app?: McpAppRef;
  artifact?: Artifact;
}

/** A file the agent shared: its content when it was shown (text, or a data URL for a picture). */
export interface Artifact {
  title: string;
  path: string;
  lang: "html" | "svg" | "markdown" | "mermaid" | "image";
  content: string;
}
