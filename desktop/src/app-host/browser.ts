/**
 * The agent's built-in browser (src/code/browser.ts) needs a web view, which the native app doesn't have yet
 * (docs/product/desktop-core.md#what-it-doesnt-do-yet). The agent isn't offered it, and a call to it is refused.
 */

import { ToolError } from "../code/rules.js";

export const BROWSER: boolean = false;

const none = async (): Promise<never> => {
  throw new ToolError("This version of the app has no built-in browser yet.");
};
export const browserTool = none;
export const browserView = none;
export const browserSettings = none;
export const closeBrowser = (): void => undefined;
export const setBrowserEmitter = (): void => undefined;
