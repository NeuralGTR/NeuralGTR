/**
 * The extension's own preferences (docs/product/browser-extension.md#settings): the language of its pages and how the
 * side-panel chat writes and sends. Kept in chrome.storage.local, set on the settings page, followed by every open page
 * and the service worker. The theme is the app's own setting (lib/theme.ts, the extension's localStorage), so a page
 * can read it before it shows anything. The words and defaults match the app's Settings.
 */

import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { startLocale } from "@/lib/i18n/core";
import { type LanguageChoice, parseLanguage } from "@/lib/i18n/language-choice";
import { browserLocale } from "@/lib/i18n/locale";
import { applyTheme, loadTheme, THEME_KEY } from "@/lib/theme";

export interface Preferences {
  /** The language of the extension's words; "auto" follows the browser. */
  language: LanguageChoice;
  /** Which key sends a message in the side panel; the other one adds a new line. */
  sendKey: "enter" | "mod-enter";
  /** The person's own instructions, sent at the start of every side-panel chat. */
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  /** Whether the side panel opens with the tab beside it shared (its chip still turns it on or off). */
  useTab: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  language: "auto",
  sendKey: "enter",
  systemPrompt: "",
  temperature: DEFAULT_SETTINGS.temperature,
  maxTokens: DEFAULT_SETTINGS.maxTokens,
  useTab: true,
};

export const PREFERENCES_KEY = "preferences";
export const MAX_TEMPERATURE = 1.5;
export const MAX_REPLY_TOKENS = 8192;

const within = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

/** What storage holds as preferences: anything missing or out of range gets its default or the nearest limit. */
export function cleanPreferences(raw: unknown): Preferences {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PREFERENCES;
  return {
    language: parseLanguage(p.language) ?? d.language,
    sendKey: p.sendKey === "mod-enter" ? "mod-enter" : d.sendKey,
    systemPrompt: typeof p.systemPrompt === "string" ? p.systemPrompt : d.systemPrompt,
    temperature: within(p.temperature, 0, MAX_TEMPERATURE, d.temperature),
    maxTokens: Math.round(within(p.maxTokens, 1, MAX_REPLY_TOKENS, d.maxTokens)),
    useTab: typeof p.useTab === "boolean" ? p.useTab : d.useTab,
  };
}

export const loadPreferences = async (): Promise<Preferences> => cleanPreferences((await chrome.storage.local.get(PREFERENCES_KEY))[PREFERENCES_KEY]);

let saving: Promise<void> = Promise.resolve();

/** Saves some preferences, one save after another, so two quick changes don't undo each other. */
export function savePreferences(change: Partial<Preferences>): Promise<void> {
  const next = saving.then(async () => chrome.storage.local.set({ [PREFERENCES_KEY]: cleanPreferences({ ...(await loadPreferences()), ...change }) }));
  saving = next.catch(() => undefined);
  return next;
}

/** Whether Enter with these modifiers sends the message (Shift+Enter always adds a line). */
export const sendsMessage = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; isComposing: boolean }, sendKey: Preferences["sendKey"]) =>
  e.key === "Enter" && !e.shiftKey && !e.isComposing && (sendKey === "enter" || e.metaKey || e.ctrlKey);

/** Loads the chosen language's words and makes them current: the browser's language on "auto". */
export async function useLanguage(choice: LanguageChoice): Promise<void> {
  const locale = choice === "auto" ? browserLocale() : choice;
  await startLocale(locale);
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** Calls `fn` when a page or the service worker saved new preferences. */
export function onPreferences(fn: (now: Preferences, before: Preferences) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    const c = changes[PREFERENCES_KEY];
    if (area === "local" && c) fn(cleanPreferences(c.newValue), cleanPreferences(c.oldValue));
  });
}

/** What every page of the extension does before it shows any words: the theme and the language, and the theme kept in step. */
export async function startPage(): Promise<Preferences> {
  applyTheme(loadTheme());
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY || e.key === null) applyTheme(loadTheme());
  });
  const p = await loadPreferences();
  await useLanguage(p.language);
  return p;
}
