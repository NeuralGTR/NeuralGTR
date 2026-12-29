/**
 * A page that lost one of its scripts on the way stays at its loading screen for good, as nothing in it runs to notice
 * (docs/product/desktop.md#a-window-that-stays-at-its-loading-screen). So the main process looks once all of it has loaded, and loads it again, once, without its cache.
 */

import type { WebContents } from "electron";

/** How long after its files the page may still be starting. Being wrong costs a slow computer one more load, before anything could be typed. */
export const STARTS_WITHIN_MS = 10_000;

/** The loading screen of web/src/components/chat/chat-app.tsx. */
const WAITS = `!!document.querySelector(".app-splash")`;

export function loadsAgainIfStuck(page: Pick<WebContents, "on" | "isDestroyed" | "executeJavaScript" | "reloadIgnoringCache">, say: (what: string) => void): void {
  let again = false;
  let look: NodeJS.Timeout | undefined;
  page.on("did-start-loading", () => clearTimeout(look));
  page.on("destroyed", () => clearTimeout(look));
  page.on("did-finish-load", () => {
    clearTimeout(look);
    look = setTimeout(() => {
      if (page.isDestroyed()) return;
      void page.executeJavaScript(WAITS).then(
        (waits) => {
          if (!waits || page.isDestroyed()) return;
          say(`[app] A window is still at its loading screen ${STARTS_WITHIN_MS / 1000} s after its page came${again ? ", also the second time" : ", so it loads again"}.`);
          if (again) return;
          again = true;
          page.reloadIgnoringCache();
        },
        () => undefined, // The page went away meanwhile.
      );
    }, STARTS_WITHIN_MS);
  });
}
