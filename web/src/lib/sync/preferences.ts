/**
 * Preferences kept outside the chat settings that follow the account (docs/product/sync.md#what-syncs): the theme,
 * the language, NeuralGTR Code's settings and its turned-off skills, as one synced item (`preferences`). Each stays in its own store;
 * this reads them together, writes a synced copy back into them, and says when any changes.
 *
 * What decides what runs on a computer without asking stays on that computer: your own permission rules, computer
 * access and the default permission mode (`PER_DEVICE`). A copy from the account can't widen them.
 */

import { codeSettings, onCodeSettings, parseCodeSettings, setCodeSettings, type CodeSettings } from "@/lib/agent/code-settings";
import { onSkillsOff, setSkillsOff, skillsOff } from "@/lib/agent/skill-settings";
import { loadLanguage, onLanguage, parseLanguage, saveLanguage, type LanguageChoice } from "@/lib/i18n/language-choice";
import { loadTheme, onTheme, saveCustomTheme, saveTheme, type Theme } from "@/lib/theme";

const PER_DEVICE = ["rules", "computer", "defaultMode"] as const;
type PerDevice = (typeof PER_DEVICE)[number];

export interface Preferences {
  theme: Theme;
  /** Missing in a copy from a device older than the setting; this device then keeps its own. */
  language?: LanguageChoice;
  code: Omit<CodeSettings, PerDevice>;
  skillsOff: string[];
}

const shared = (c: CodeSettings): Preferences["code"] => {
  const out: Partial<CodeSettings> = { ...c };
  for (const k of PER_DEVICE) delete out[k];
  return out as Preferences["code"];
};

export function readPreferences(): Preferences {
  return { theme: loadTheme(), language: loadLanguage(), code: shared(codeSettings()), skillsOff: [...skillsOff()].sort() };
}

/** A synced copy, each part checked as its own store checks it; this device's own parts kept. Null when unreadable. */
export function parsePreferences(v: unknown, here: CodeSettings): Preferences | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  const theme: Theme = p.theme === "light" || p.theme === "dark" ? p.theme : "system";
  const code = parseCodeSettings(JSON.stringify({ ...(p.code && typeof p.code === "object" ? p.code : {}), ...Object.fromEntries(PER_DEVICE.map((k) => [k, here[k]])) }));
  const off = Array.isArray(p.skillsOff) ? p.skillsOff.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(0, 500) : [];
  return { theme, language: parseLanguage(p.language), code: shared(code), skillsOff: [...new Set(off)].sort() };
}

/** Writes a synced copy into the stores; only what differs, so nothing changes (or fires) for an equal copy. */
export function writePreferences(v: unknown): void {
  const p = parsePreferences(v, codeSettings());
  if (!p) return;
  const now = readPreferences();
  if (p.theme !== now.theme) {
    // A theme picked on another device replaces a plugin's theme here, as picking it here does.
    saveCustomTheme(null);
    saveTheme(p.theme);
  }
  // Takes effect at the next page load: switching the page's language under the user would lose what they were doing.
  if (p.language && p.language !== now.language) void saveLanguage(p.language);
  if (JSON.stringify(p.code) !== JSON.stringify(now.code)) setCodeSettings(p.code);
  if (JSON.stringify(p.skillsOff) !== JSON.stringify(now.skillsOff)) setSkillsOff(p.skillsOff);
}

/** Called when any of them changes. */
export function onPreferences(fn: () => void): () => void {
  const offs = [onTheme(fn), onLanguage(fn), onCodeSettings(fn), onSkillsOff(fn)];
  return () => offs.forEach((off) => off());
}
