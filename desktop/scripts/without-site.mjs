// The website and the docs site aren't part of the desktop apps: their server answers those addresses with the chat (routeFor
// in web/src/lib/surface.ts). Next still writes every one of their pages in every language, most of the build's size, so
// the ones it wrote are taken out. Their code stays: Next loads its list of pages whole.
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

import { isSitePage } from "../../web/src/lib/site-pages.ts";
import { LOCALES } from "../../web/src/messages/locales.ts";

const isDocs = (p) => p === "/docs" || p.startsWith("/docs/");

/** Takes the website's prerendered pages out of the server at `out`, and says how many files and folders went. */
export function withoutSite(out) {
  const app = path.join(out, ".next", "server", "app");
  let gone = 0;
  const drop = (dir, name) => {
    rmSync(path.join(dir, name), { recursive: true });
    gone += 1;
  };
  for (const locale of LOCALES) {
    // The home page: en.html, en.rsc, en.meta, en.segments/.
    for (const name of readdirSync(app)) if (name.startsWith(`${locale}.`)) drop(app, name);
    const dir = path.join(app, locale);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const page = `/${name.replace(/\.(html|rsc|meta|segments)$/, "")}`;
      if (isSitePage(page) || isDocs(page)) drop(dir, name);
    }
  }
  if (!gone) throw new Error(`No website pages at ${app}: Next keeps them somewhere else now, or no longer writes them`);
  return gone;
}
