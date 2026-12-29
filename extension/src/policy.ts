/**
 * What the extension lets NeuralGTR do (docs/product/browser-extension.md#what-it-asks-and-refuses). Pure, so the rules are tested as a
 * table (policy.test.ts); background.ts applies them before every call. The page rules are shared with the desktop
 * app's built-in browser (web/src/lib/browser/policy.ts).
 */

export { needsAsk, refusal, siteOf, type SiteAnswer, type Use } from "@/lib/browser/policy";

/**
 * Whether a link from the desktop app or ngtr may be made: a loopback address only, and a pairing code in the form
 * the app shows (8 letters and digits, no look-alikes).
 */
export const PAIR_CODE = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/;
export const normalCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");
