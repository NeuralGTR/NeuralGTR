/**
 * The desktop app's language for its menus, tray, dialogs and notifications (docs/product/i18n.md#choosing-the-language):
 * the Language setting, which the page keeps in the `LOCALE_COOKIE` cookie of the window's session, else the system's
 * languages. The page itself follows the same cookie through the bundled server's proxy. Main process only.
 */

import { app, session } from "electron";

import { setCurrentLocale } from "@/lib/i18n/core";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locale";
import { DEFAULT_LOCALE, loadLocale, type Locale } from "@/messages";

import { systemLocale } from "./i18n.js";

let current: Locale = DEFAULT_LOCALE;

/** The language to show now; English until `followLanguage` has loaded the chosen one. */
export const appLocale = (): Locale => current;

async function settle(cookie: string | undefined): Promise<boolean> {
  const want = isLocale(cookie) ? cookie : systemLocale(app.getPreferredSystemLanguages());
  // Loaded first, so no translator sees a language whose words aren't there yet.
  await loadLocale(want);
  const changed = want !== current;
  current = want;
  // Shared web code that builds words without naming a language (lib/i18n/core.ts) follows it too.
  setCurrentLocale(want);
  return changed;
}

/** Reads the setting once the app is ready, then follows it: `onChange` rebuilds what is already on screen (the menu). */
export async function followLanguage(onChange: () => void): Promise<void> {
  const ses = session.fromPartition("persist:neuralgtr");
  const [saved] = await ses.cookies.get({ name: LOCALE_COOKIE });
  await settle(saved?.value);
  ses.cookies.on("changed", (_event, cookie, _cause, removed) => {
    if (cookie.name !== LOCALE_COOKIE) return;
    void settle(removed ? undefined : cookie.value).then((changed) => changed && onChange());
  });
}
