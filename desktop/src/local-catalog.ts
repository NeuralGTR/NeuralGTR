/**
 * The recommended local models in the desktop app (docs/product/local-models.md#recommended-models): the list bundled
 * with the app (web/src/lib/models/local-catalog.ts), or a newer one the website serves beside the update feed. The app
 * asks for it at most once a day, with nothing about the user or the computer in the request (the address is the same for
 * everyone), and judges what fits here itself. A newer list that brings a model better than every one the user has
 * downloaded tells them once, in a system notification that opens Settings → Models.
 *
 * Kept in `<userData>/local-catalog.json`: the last list served, and the models the user was told about.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { Notification, app } from "./app-host/system.js";

import { BUNDLED_CATALOG, catalogFrom, newerCatalog, worthTelling, type Catalog } from "@/lib/models/local-catalog";

import { translator } from "./i18n.js";
import { updateFeedUrl } from "./policy.js";

const DAY = 24 * 60 * 60 * 1000;
const file = () => path.join(app.getPath("userData"), "local-catalog.json");

interface Saved {
  catalog: Catalog | null;
  told: string[];
  checkedAt: number;
}

function load(): Saved {
  try {
    const j = JSON.parse(readFileSync(file(), "utf8")) as Record<string, unknown>;
    const told = Array.isArray(j.told) ? j.told.filter((x): x is string => typeof x === "string").slice(-100) : [];
    return { catalog: catalogFrom(j.catalog), told, checkedAt: typeof j.checkedAt === "number" ? j.checkedAt : 0 };
  } catch {
    return { catalog: null, told: [], checkedAt: 0 };
  }
}

let saved: Saved | null = null;
const state = () => (saved ??= load());
const save = () => {
  try {
    writeFileSync(file(), JSON.stringify(state()));
  } catch {
    // Read-only data folder: the list is asked for again next launch.
  }
};

/** The list in use: the newer of the bundled one and the one last served. */
export const currentCatalog = (): Catalog => newerCatalog(BUNDLED_CATALOG, state().catalog);

/** Asks for the served list when the last ask is a day old; null when there is no feed or the answer wasn't a list. */
async function fetchCatalog(feed: string | null): Promise<Catalog | null> {
  const url = updateFeedUrl(feed, process.platform, process.arch, app.getVersion())?.catalog;
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    return res.ok ? catalogFrom(await res.json()) : null;
  } catch {
    return null;
  }
}

/**
 * Checks for a newer list now and then once a day. `feed` is the address the list is served beside; `changed` refreshes the window; `better` reads the model that
 * would now beat every downloaded one (local-core's status), and `open` shows Settings → Models.
 */
export function watchCatalog(o: { feed: string | null; changed: () => void; better: () => Promise<{ repo: string; name: string } | null>; open: () => void }): void {
  const t = translator("desktop.localModels");
  const check = async () => {
    const s = state();
    if (Date.now() - s.checkedAt < DAY) return;
    const before = currentCatalog();
    const served = await fetchCatalog(o.feed);
    s.checkedAt = Date.now();
    if (served) s.catalog = served;
    save();
    if (currentCatalog().updated === before.updated) return;
    o.changed();
    const better = await o.better().catch(() => null);
    if (!better || !worthTelling(before, better, s.told)) return;
    s.told.push(better.repo);
    save();
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: t("betterTitle"), body: t("betterBody", { name: better.name }) });
    n.on("click", o.open);
    n.show();
  };
  setTimeout(() => void check(), 30_000).unref();
  setInterval(() => void check(), 6 * 60 * 60 * 1000).unref();
}
