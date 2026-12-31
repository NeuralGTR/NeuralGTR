/**
 * Keeping the computer awake while NeuralGTR works (docs/product/desktop.md#keeping-the-computer-awake): pure rules,
 * keep-awake.ts is the driver. "Working" is a Code turn running, or a local model loading, answering or downloading.
 */

/** Settings → General → Keep this computer awake. */
export type AwakeMode = "off" | "working" | "display";
export const AWAKE_MODES: readonly AwakeMode[] = ["off", "working", "display"];
/** On by default while working: a long Code turn or download shouldn't stop because the computer went to sleep. */
export const DEFAULT_AWAKE: AwakeMode = "working";

/** The saved setting, checked where it is read: anything else is the default. */
export function awakeModeFrom(json: unknown): AwakeMode {
  const mode = json && typeof json === "object" ? (json as { mode?: unknown }).mode : undefined;
  return AWAKE_MODES.includes(mode as AwakeMode) ? (mode as AwakeMode) : DEFAULT_AWAKE;
}

/**
 * What the powerSaveBlocker (app-host/system.ts) should hold: nothing, the system awake (the screen may still turn off), or the
 * screen on too. Closing a laptop's lid still puts it to sleep; no app can stop that.
 */
export function blockerFor(mode: AwakeMode, working: boolean): "prevent-app-suspension" | "prevent-display-sleep" | null {
  if (!working || mode === "off") return null;
  return mode === "display" ? "prevent-display-sleep" : "prevent-app-suspension";
}
