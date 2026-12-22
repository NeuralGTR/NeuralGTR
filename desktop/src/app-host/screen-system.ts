/**
 * What screen control needs of the operating system (src/code/screen-system.ts), asked of the native app: it has the
 * permissions, takes the pictures and draws the glow, the cursor and the bar. The input still goes through
 * `ngtr-input`, started by this host and told which process the app's windows belong to.
 */

import type { Display, OverlayAction, Source } from "../code/screen-system.js";

import { ask, tell, type Facts, type Screen } from "./native.js";

export type { Display, OverlayAction, Picture, Rectangle, Source } from "../code/screen-system.js";

export const GLIDE_MS = 420;

/** The app starts this host itself. Read once: a process whose parent ended gets another one. */
export const appPid = process.ppid;

let facts: Facts = { screens: [], recording: false, accessibility: false, bundle: null };

export async function refresh(): Promise<void> {
  facts = await ask("facts", {});
}

export const recordingAllowed = (): boolean => facts.recording;
export const accessibilityAllowed = (): boolean => facts.accessibility;
export const askAccessibility = async (): Promise<void> => void (await ask("screen.ask-accessibility", {}));
export const bundleId = (): string | undefined => facts.bundle ?? undefined;

/** Already in the units `ngtr-input` takes, so nothing is left to scale. */
export const displays = (): Display[] => facts.screens.map((s) => ({ id: s.id, bounds: s.bounds, workArea: s.work, scaleFactor: 1 }));
export const toPhysical = (p: { x: number; y: number }): { x: number; y: number } => p;

export async function sources(kind: "screen" | "window", size: { width: number; height: number }): Promise<Source[]> {
  const { pictures } = await ask("screen.pictures", { of: kind === "screen" ? "screens" : "windows", ...size });
  return pictures.map((p) => ({
    id: `${kind}:${p.id}:0`,
    name: p.name,
    display_id: kind === "screen" ? String(p.id) : "",
    thumbnail: { isEmpty: () => !p.jpeg.length, getSize: () => ({ width: p.width, height: p.height }), toJPEG: () => p.jpeg },
  }));
}

let onAction: ((what: OverlayAction) => void) | null = null;
let onStopKey: (() => void) | null = null;

/** The bar's buttons and Esc, as the app hears them (`app:screen`). */
export function screenAction(what: OverlayAction): void {
  if (what === "stop" && onStopKey) onStopKey();
  else onAction?.(what);
}

export function stopKey(fn: (() => void) | null): void {
  if (!fn === !onStopKey) return;
  onStopKey = fn;
  tell("screen.stop-key", { on: fn !== null });
}

let state: { screen: Screen; paused: boolean; hidden: boolean } | null = null;
let windows: number[] = [];

/** Fails when the app doesn't show it: the screen is never used without the user seeing it. */
async function draw(change: Partial<NonNullable<typeof state>>): Promise<void> {
  if (!state) return;
  state = { ...state, ...change };
  const shown = await ask("screen.overlay", state);
  // Taken away meanwhile: those windows are gone.
  if (state) windows = shown.windows;
}

export const overlay = {
  async show(d: Display, fn: (what: OverlayAction) => void): Promise<void> {
    onAction = fn;
    state ??= { screen: { id: d.id, bounds: d.bounds, work: d.workArea }, paused: false, hidden: false };
    await draw({ screen: { id: d.id, bounds: d.bounds, work: d.workArea } });
  },
  hide: (on: boolean): Promise<void> => draw({ hidden: on }),
  pause: (on: boolean): void => void draw({ paused: on }).catch((e: unknown) => console.warn(e)),
  move: (p: { x: number; y: number }): void => tell("screen.pointer", { ...p, click: false }),
  ripple: (p: { x: number; y: number }): void => tell("screen.pointer", { ...p, click: true }),
  ids: (): number[] => windows,
  close(): void {
    if (state) tell("screen.overlay", { screen: null, paused: false, hidden: false });
    state = null;
    windows = [];
    onAction = null;
  },
};
