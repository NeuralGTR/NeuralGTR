/**
 * Which skills are turned off in NeuralGTR Code (docs/product/desktop.md#skills-and-slash-commands). Kept in
 * this app's storage, and synced with the account (lib/sync/preferences.ts), by name, for every project: a turned-off skill isn't listed to the
 * agent, isn't in the / menu, and the skill tool won't load it.
 */

const KEY = "neuralgtr.code.skills.off";
const listeners = new Set<() => void>();

export function skillsOff(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function setSkillOff(name: string, off: boolean): void {
  const s = skillsOff();
  if (off) s.add(name);
  else s.delete(name);
  setSkillsOff([...s]);
}

/** Replaces the whole list (account sync, lib/sync/preferences.ts). */
export function setSkillsOff(names: readonly string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set(names)]));
  } catch {
    // not saved
  }
  listeners.forEach((fn) => fn());
}

export function onSkillsOff(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
