import path from "node:path";

import { defineConfig } from "vitest/config";

// ngtr's own modules (cli/) import the web app's code by its `@/` alias, as scripts/build-cli.mjs bundles it.
// `server-only` is an empty module for ngtr, as there (cli/standalone.ts runs the web app's provider code in ngtr).
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "../web/src"),
      "server-only": path.resolve(import.meta.dirname, "../web/node_modules/server-only/empty.js"),
    },
  },
});
