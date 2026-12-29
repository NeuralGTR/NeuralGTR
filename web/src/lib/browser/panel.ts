/** What the built-in browser's panel shows about a page and its history (components/code/browser-panel.tsx). Pure. */

import { siteOf } from "./policy";
import type { BrowserState, Visit } from "./state";

/** The connection sign beside the address: a padlock, a warning, or that the page is on this computer. */
export type Connection = "secure" | "insecure" | "local" | "certificate";

export function connectionOf(s: Pick<BrowserState, "open" | "kind" | "url" | "problem">): Connection | null {
  if (!s.open) return null;
  if (s.problem?.kind === "certificate") return "certificate";
  if (s.kind === "local") return "local";
  if (s.problem) return null;
  return s.url.startsWith("https:") ? "secure" : "insecure";
}

/** An address as the field shows it while it isn't edited: without https:// and a lone slash. http:// stays, as a warning. */
export const shortAddress = (url: string): string => url.replace(/^https:\/\//, "").replace(/^([^/?#]+)\/$/, "$1");

export const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host.replace(/^www\./, "") : url);

/** The sites visited last, one each, for the start page. `visits` is newest first. */
export function recentSites(visits: readonly Visit[], max = 8): { site: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const v of visits) {
    const site = siteOf(v.url);
    if (site && !seen.has(site)) seen.set(site, hostOf(site));
    if (seen.size >= max) break;
  }
  return [...seen].map(([site, name]) => ({ site, name }));
}

/** The next row of a list for the arrow keys: -1 is the typed words themselves, and it wraps around. */
export function moveRow(at: number, by: 1 | -1, count: number): number {
  const next = at + by;
  return next < -1 ? count - 1 : next >= count ? -1 : next;
}
