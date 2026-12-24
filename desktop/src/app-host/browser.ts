/**
 * The built-in browser (src/code/browser.ts) in the native app. It doesn't open websites yet (docs/product/desktop-core.md):
 * the agent isn't offered it, a call to it is refused, and Settings has no Browser section. What Settings shows and
 * changes is ready behind `NEURALGTR_NATIVE_WEBSITES=on`, which opens no website by itself.
 */

import type { BrowserWindow } from "electron";

import type { BrowserSettingsInfo } from "@/lib/browser/state";

import { appLocale } from "../app-locale.js";
import { allowedSites, forgetApprovals } from "../code/browser-approvals.js";
import { askNative } from "../code/browser-dialogs.js";
import type { ViewOp } from "../code/browser-rules.js";
import { clearHistory, searchEngine, setSearchEngine } from "../code/browser-store.js";
import { SEARCH_ENGINES } from "../code/browser-web-rules.js";
import { ToolError } from "../code/rules.js";
import { translator } from "../i18n.js";

export const BROWSER: boolean = false;
const t = translator("desktop.browser", appLocale);

const none = async (): Promise<never> => {
  throw new ToolError("This version of the app has no built-in browser yet.");
};
export const browserTool = none;
export const browserView = none;
export const closeBrowser = (): void => undefined;
export const setBrowserEmitter = (): void => undefined;

/** Settings → Browser, or null where it isn't there. No website has a page here yet, so none has been given a permission. */
export async function browserSettings(_win: BrowserWindow, op: ViewOp, nameOf: (id: string) => string | undefined): Promise<BrowserSettingsInfo | { cleared: boolean } | null> {
  if (process.env.NEURALGTR_NATIVE_WEBSITES !== "on") return op.op === "settings" ? null : none();
  switch (op.op) {
    case "settings":
      break;
    case "engine":
      setSearchEngine(op.engine);
      break;
    case "forget-site":
      if (op.project) forgetApprovals({ id: op.project }, op.site);
      break;
    case "clear": {
      const answer = await askNative({ message: t("clearTitle"), detail: t("clearDetail"), buttons: [t("clear"), t("cancel")] });
      if (answer !== 0) return { cleared: false };
      forgetApprovals();
      await clearHistory();
      return { cleared: true };
    }
    default:
      return none();
  }
  return {
    engine: searchEngine(),
    engines: Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, name: e.name })),
    sites: allowedSites().map((s) => ({ ...s, name: nameOf(s.project) ?? "" })),
    permissions: [],
  };
}
