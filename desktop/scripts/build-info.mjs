// Writes dist/build-info.json: settings fixed at build time (src/updates.ts, src/account.ts). NEURALGTR_UPDATE_FEED is
// the https address of the update feed (docs/product/desktop.md#updates); unset, the build doesn't update itself.
// NEURALGTR_ACCOUNT_SERVER is the NeuralGTR service the app offers to sign in to (docs/product/desktop.md#signing-in);
// unset, a run from source signs in to http://localhost:3000 and a packaged build asks for the address.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
mkdirSync(dist, { recursive: true });
const updateFeed = process.env.NEURALGTR_UPDATE_FEED?.trim() || null;
const accountServer = process.env.NEURALGTR_ACCOUNT_SERVER?.trim() || null;
writeFileSync(path.join(dist, "build-info.json"), JSON.stringify({ updateFeed, accountServer }, null, 2) + "\n");
console.log(`update feed: ${updateFeed ?? "none (updates off)"}`);
console.log(`account server: ${accountServer ?? "none (localhost:3000 from source, asked when packaged)"}`);
