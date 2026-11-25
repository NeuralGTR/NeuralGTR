// Writes dist/build-info.json: settings fixed at build time (src/updates.ts). NEURALGTR_UPDATE_FEED is the
// https address of the update feed (docs/product/desktop.md#updates); unset, the build doesn't update itself.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
mkdirSync(dist, { recursive: true });
const updateFeed = process.env.NEURALGTR_UPDATE_FEED?.trim() || null;
writeFileSync(path.join(dist, "build-info.json"), JSON.stringify({ updateFeed }, null, 2) + "\n");
console.log(`update feed: ${updateFeed ?? "none (updates off)"}`);
