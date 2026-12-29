/**
 * Where the browser loads the large libraries few replies need: Pyodide, Mermaid, and the voice libraries and Silero's
 * model (docs/operations/hosting.md#web-app-settings-for-hosting). jsDelivr unless the server sets `NEURALGTR_CDN_URL` to a
 * mirror of it, for a network that can't reach jsDelivr. The server writes the address into every page
 * (`<meta name="neuralgtr-cdn">`, app/layout.tsx), so changing it needs no rebuild. Paths are jsDelivr's, version
 * pinned (`npm/<package>@<version>/...`), so a mirror keeps the same layout.
 */

export const DEFAULT_CDN = "https://cdn.jsdelivr.net/";
export const CDN_META = "neuralgtr-cdn";

/**
 * `NEURALGTR_CDN_URL` checked: an https address (a path is kept, so a mirror can live under one), ending in `/`.
 * Anything else is jsDelivr, so a typo can't send the page's scripts somewhere unexpected.
 */
export function cdnBase(raw: string | null | undefined): string {
  if (!raw?.trim()) return DEFAULT_CDN;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return DEFAULT_CDN;
    return `${u.origin}${u.pathname.replace(/\/*$/, "/")}`;
  } catch {
    return DEFAULT_CDN;
  }
}

/**
 * The address of `path` on the mirror the page names. Absolute, and read when a module loads in the page, so the
 * workers started from a blob and the sandboxed preview frames get the address itself (they can't reach the app's
 * host to ask). Outside a page (the server, a test), jsDelivr.
 */
export function cdnUrl(path: string): string {
  const named = typeof document === "undefined" ? null : document.querySelector<HTMLMetaElement>(`meta[name="${CDN_META}"]`)?.content;
  return cdnBase(named) + path;
}
