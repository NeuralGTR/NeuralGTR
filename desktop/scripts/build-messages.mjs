// Copies the web app's message catalogs into dist/messages, where a packaged app's main process reads them
// (src/i18n.ts, docs/product/i18n.md#outside-react). Run from the repository, it reads web/src/messages directly.
import { cpSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.resolve(here, "..", "..", "web", "src", "messages");
const to = path.resolve(here, "..", "dist", "messages");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true, filter: (p) => !p.endsWith(".ts") });
console.log("messages -> dist/messages");
