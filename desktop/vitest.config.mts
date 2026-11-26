import path from "node:path";

import { defineConfig } from "vitest/config";

// ngtr's own modules (cli/) import the web app's code by its `@/` alias, as scripts/build-cli.mjs bundles it.
export default defineConfig({ resolve: { alias: { "@": path.resolve(import.meta.dirname, "../web/src") } } });
