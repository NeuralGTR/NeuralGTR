/**
 * When a local model loads before a message asks for it (Settings → Models → On this computer,
 * docs/product/local-models.md#loading-and-unloading). The choices are shared with the desktop app, which keeps them
 * (desktop/src/local-core.ts). A message always loads its model, whatever is set here.
 */

/** When the window opens and when one is picked, only when one is picked, or never ahead of a message. */
export const LOAD_WHEN = ["open", "pick", "message"] as const;
export type LoadWhen = (typeof LOAD_WHEN)[number];

/** Where that holds. */
export const LOAD_IN = ["both", "chat", "code"] as const;
export type LoadIn = (typeof LOAD_IN)[number];

export interface LoadSettings {
  loadWhen: LoadWhen;
  loadIn: LoadIn;
}

/**
 * Whether a place's chosen model loads now. `opening`: the window is showing its first choice, not one just picked;
 * opening never pushes out a model something else is using (`othersRunning`), while picking one is asking for it.
 */
export function loadsAhead(s: LoadSettings, place: "chat" | "code", opening: boolean, othersRunning: boolean): boolean {
  if (s.loadWhen === "message" || (s.loadIn !== "both" && s.loadIn !== place)) return false;
  return !opening || (s.loadWhen === "open" && !othersRunning);
}
