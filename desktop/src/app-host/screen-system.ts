/**
 * What screen control (src/code/screen.ts) needs of the operating system: this host has no
 * windows, so `ngtr-input --screen` (desktop/native/input/src/screen/) knows the screens and macOS's permissions, takes the
 * pictures, draws the glow, the cursor and the bar, and hears Esc. macOS counts it as the app, which started this host.
 * One JSON request a line, answered in order; the user's Pause, Resume and Stop come in between.
 */

import readline from "node:readline";

import { spawn, type ChildProcessWithoutNullStreams } from "../start.js";
import { bundleIdIn, inputEnv, program } from "../programs.js";

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Display {
  id: number;
  bounds: Rectangle;
  /** Without the menu bar, the taskbar and the Dock. */
  workArea: Rectangle;
  scaleFactor: number;
}
export interface Picture {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toJPEG(quality: number): Buffer;
}
/** A screen or a window the system can picture. */
export interface Source {
  /** `window:<the system's window id>:<n>` for a window. */
  id: string;
  name: string;
  display_id: string;
  thumbnail: Picture;
}
export type OverlayAction = "pause" | "resume" | "stop";

export const GLIDE_MS = 420;

const CALL_MS = 15_000;
/** Wayland's portal may ask the user first. */
const PICTURE_MS = 180_000;

/** In the units `ngtr-input` takes: points on macOS, physical pixels on Windows and Linux. */
interface Screen {
  id: number;
  bounds: Rectangle;
  /** Without the menu bar, the taskbar and the Dock. */
  work: Rectangle;
}
type Reply = Record<string, unknown> & { ok?: boolean; error?: string; event?: string };

/** The app starts this host itself. Read once: a process whose parent ended gets another one. */
const appPid = process.ppid;

class Screens {
  private readonly proc: ChildProcessWithoutNullStreams;
  private readonly waiting: ((r: Reply) => void)[] = [];
  gone = false;

  constructor() {
    this.proc = spawn(program("ngtr-input"), ["--screen"], { stdio: ["pipe", "pipe", "pipe"], env: inputEnv() });
    readline.createInterface({ input: this.proc.stdout }).on("line", (line) => {
      let r: Reply;
      try {
        r = JSON.parse(line) as Reply;
      } catch {
        r = { ok: false };
      }
      if (typeof r.event !== "string") return void this.waiting.shift()?.(r);
      if (r.event === "pause" || r.event === "resume" || r.event === "stop") heard(r.event);
    });
    this.proc.stderr.resume();
    // A write to a program that is gone; its end is heard below.
    this.proc.stdin.on("error", () => undefined);
    this.proc.on("exit", () => this.end());
    this.proc.on("error", () => this.end());
  }

  get pid(): number | undefined {
    return this.proc.pid;
  }

  private end(): void {
    if (this.gone) return;
    this.gone = true;
    for (const w of this.waiting.splice(0)) w({ ok: false });
    // The glow and the way to stop went with it, so screen control ends too.
    if (state) heard("stop");
  }

  call(req: Record<string, unknown>, ms = CALL_MS): Promise<Reply> {
    if (this.gone) return Promise.reject(new Error("The screen helper isn't running."));
    return new Promise((resolve, reject) => {
      // One that hangs can't be trusted to show the glow or to hear Stop.
      const timer = setTimeout(() => this.proc.kill("SIGKILL"), ms);
      this.waiting.push((r) => {
        clearTimeout(timer);
        if (r.ok === true) resolve(r);
        else reject(new Error(r.error ?? "The screen helper stopped."));
      });
      this.proc.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }
}

let screens: Screens | null = null;
let facts: { screens: Screen[]; recording: boolean; accessibility: boolean } = { screens: [], recording: false, accessibility: false };

/** Only `refresh` starts it, so its process is known (`ownPids`) before anything is clicked. */
const running = (): Screens => {
  if (!screens || screens.gone) throw new Error("The screen helper isn't running.");
  return screens;
};

export async function refresh(): Promise<void> {
  if (!screens || screens.gone) screens = new Screens();
  facts = { screens: [], recording: false, accessibility: false };
  // Without a screen (a Linux session with no display) there is nothing to control, which is said when it is tried.
  const r = await screens.call({ op: "facts" }).catch(() => null);
  if (r) facts = { screens: Array.isArray(r.screens) ? (r.screens as Screen[]) : [], recording: r.recording === true, accessibility: r.accessibility === true };
}

export const ownPids = (): number[] => [process.pid, appPid, ...(screens?.pid && !screens.gone ? [screens.pid] : [])];
export const recordingAllowed = (): boolean => facts.recording;
export const accessibilityAllowed = (): boolean => facts.accessibility;
export const askAccessibility = async (): Promise<void> => void (await running().call({ op: "ask-accessibility" }));
/** The app's, whose bundle this program is in. */
export const bundleId = (): string | undefined => {
  const contents = /^.*?\.app\/Contents(?=\/)/.exec(process.execPath)?.[0];
  return contents ? bundleIdIn(contents) : undefined;
};

/** Already in the units `ngtr-input` takes, so nothing is left to scale. */
export const displays = (): Display[] => facts.screens.map((s) => ({ id: s.id, bounds: s.bounds, workArea: s.work, scaleFactor: 1 }));
export const toPhysical = (p: { x: number; y: number }): { x: number; y: number } => p;

export async function sources(kind: "screen" | "window", size: { width: number; height: number }, window?: number): Promise<Source[]> {
  // Only the window that was asked for is ever pictured.
  if (kind === "window" && window === undefined) return [];
  const r = await running().call({ op: "pictures", ...size, window: kind === "window" ? window : null }, PICTURE_MS);
  return (r.pictures as { id: number; width: number; height: number; jpeg: string }[]).map((p) => {
    const jpeg = Buffer.from(p.jpeg, "base64");
    return {
      id: `${kind}:${p.id}:0`,
      name: "",
      display_id: kind === "screen" ? String(p.id) : "",
      thumbnail: { isEmpty: () => !jpeg.length, getSize: () => ({ width: p.width, height: p.height }), toJPEG: () => jpeg },
    };
  });
}

let onAction: ((what: OverlayAction) => void) | null = null;
let onStopKey: (() => void) | null = null;

/** The bar's buttons and Esc. */
function heard(what: OverlayAction): void {
  if (what === "stop" && onStopKey) onStopKey();
  else onAction?.(what);
}

/** Done once Esc is taken, or free again: the model's own Esc mustn't end screen control. */
export async function stopKey(fn: (() => void) | null): Promise<void> {
  if (!fn === !onStopKey) return;
  onStopKey = fn;
  if (fn) await running().call({ op: "stop-key", on: true });
  else if (screens && !screens.gone) await screens.call({ op: "stop-key", on: false }).catch(() => undefined);
}

let state: { screen: Screen; paused: boolean; hidden: boolean } | null = null;
let windows: number[] = [];

/** Fails when it isn't shown, and ends screen control then: the screen is never used without the user seeing it. */
async function draw(change: Partial<NonNullable<typeof state>>): Promise<void> {
  if (!state) return;
  state = { ...state, ...change };
  try {
    const shown = await running().call({ op: "overlay", ...state });
    // Taken away meanwhile: those windows are gone.
    if (state) windows = shown.windows as number[];
  } catch (e) {
    if (state) heard("stop");
    throw e;
  }
}

const point = (p: { x: number; y: number }, click: boolean): void => {
  if (state && screens && !screens.gone) void screens.call({ op: "pointer", ...p, click }).catch(() => undefined);
};

export const overlay = {
  async show(d: Display, fn: (what: OverlayAction) => void): Promise<void> {
    onAction = fn;
    const screen = { id: d.id, bounds: d.bounds, work: d.workArea };
    state ??= { screen, paused: false, hidden: false };
    await draw({ screen });
  },
  hide: (on: boolean): Promise<void> => draw({ hidden: on }),
  pause: (on: boolean): void => void draw({ paused: on }).catch(() => undefined),
  move: (p: { x: number; y: number }): void => point(p, false),
  ripple: (p: { x: number; y: number }): void => point(p, true),
  ids: (): number[] => windows,
  close(): void {
    const shown = state !== null;
    state = null;
    windows = [];
    onAction = null;
    if (shown && screens && !screens.gone) void screens.call({ op: "overlay", screen: null, paused: false, hidden: false }).catch(() => undefined);
  },
};
