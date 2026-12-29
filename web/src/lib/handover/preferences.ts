/**
 * The theme, the language and Code's settings that came from the Electron app: each is taken where this app still has
 * the default (docs/product/desktop-core.md#from-the-electron-app). They have homes of their own outside the chats' file,
 * so the merge leaves them for the page to take when it runs next.
 */

import { codeSettings, parseCodeSettings } from "@/lib/agent/code-settings";
import { parsePreferences, readPreferences, writePreferences, type Preferences } from "@/lib/sync/preferences";

import { PREFERENCES_KEY } from "./merge";

export function takePreferences(): void {
  const raw = window.localStorage.getItem(PREFERENCES_KEY);
  if (raw === null) return;
  window.localStorage.removeItem(PREFERENCES_KEY);
  let there: Preferences | null = null;
  try {
    there = parsePreferences(JSON.parse(raw), codeSettings());
  } catch {
    // Not ours to read: what is here stays.
  }
  if (!there) return;
  const here = readPreferences();
  const unset = parseCodeSettings(null) as unknown as Record<string, unknown>;
  const code: Record<string, unknown> = { ...here.code };
  for (const [key, value] of Object.entries(there.code)) if (JSON.stringify(code[key]) === JSON.stringify(unset[key])) code[key] = value;
  const plain = here.theme === "system" && !here.look;
  writePreferences({
    theme: plain ? there.theme : here.theme,
    look: plain ? there.look : here.look,
    language: here.language === "auto" ? there.language : here.language,
    code,
    skillsOff: [...new Set([...here.skillsOff, ...there.skillsOff])],
  });
}
