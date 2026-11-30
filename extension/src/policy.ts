/**
 * What the extension lets NeuralGTR do (docs/product/browser-extension.md#what-it-asks-and-refuses). Pure, so the rules are tested as a
 * table (policy.test.ts); background.ts applies them before every call.
 */

/** A site, as approvals and the block list key it: the page's origin (scheme, host, port). */
export function siteOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

import { isSitePage } from "@/lib/site-pages";

/** Hosts a browser keeps for itself, where an extension must not act (and Chrome refuses debugging anyway). */
const STORE_HOSTS = ["chrome.google.com", "chromewebstore.google.com", "microsoftedge.microsoft.com", "addons.mozilla.org"];

/**
 * What a call does with a page: `look` reads it (READING_USER_BROWSER_TOOLS, and putting the tab in the group to
 * read), `open` goes to it, `act` clicks, types or runs a script there.
 */
export type Use = "look" | "open" | "act";

/**
 * Why NeuralGTR may not use a page at all, or null. Only http(s) pages: never the browser's own pages, other
 * extensions, local files or the extension stores; never a page with a user name or password in its address.
 * On NeuralGTR itself (a paired app's origin, or the server the side panel uses) only the public website's pages may be
 * opened and read: never its app pages (so a page can't have the agent approve or steer its own calls), and nothing is
 * clicked, typed or run there (a script on that origin would carry the person's NeuralGTR session).
 */
export function refusal(url: string, o: { apps: readonly string[]; blocked: readonly string[]; use?: Use }): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "That isn't a web address.";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return `NeuralGTR only uses web pages (http and https), not ${u.protocol.replace(/:$/, "")} pages.`;
  if (u.username || u.password) return "NeuralGTR doesn't open addresses with a user name or password in them.";
  if (STORE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return "NeuralGTR doesn't use the browser's extension store.";
  if (o.apps.includes(u.origin)) {
    if (!isSitePage(u.pathname)) return "This is NeuralGTR's own app, so NeuralGTR leaves it alone. Switch to another tab to use it there.";
    if (o.use === "act") return "This is NeuralGTR's own website: NeuralGTR can read it, but doesn't click or type there.";
  }
  if (o.blocked.some((b) => u.origin === b || hostMatches(u.hostname, b))) return `You blocked ${u.hostname} in the NeuralGTR extension.`;
  return null;
}

/** A block-list entry ("example.com" or "*.example.com") against a host. */
function hostMatches(host: string, entry: string): boolean {
  const e = entry.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!e) return false;
  if (e.startsWith("*.")) return host === e.slice(2) || host.endsWith(e.slice(1));
  return host === e || host === `www.${e}`;
}

export type SiteAnswer = "once" | "always" | "deny";

/**
 * Whether a call on a site needs the user's OK first. By default nothing does (owner, 2026-11-27): controlling the
 * browser is what the extension is for, and the block list, the refusals above and Pause still hold. People who want
 * a question turn one on: before the first action on a site they haven't allowed (`askNewSites`), or before every
 * action (`askEvery`). Looking (reading the text, a snapshot, a screenshot) never asks. An OK "once" covers that call.
 */
export const needsAsk = (site: string, o: { allowed: readonly string[]; askEvery: boolean; askNewSites: boolean; looking: boolean }) =>
  !o.looking && (o.askEvery || (o.askNewSites && !o.allowed.includes(site)));

/**
 * Whether a link from the desktop app or ngtr may be made: a loopback address only, and a pairing code in the form
 * the app shows (8 letters and digits, no look-alikes).
 */
export const PAIR_CODE = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/;
export const normalCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");
