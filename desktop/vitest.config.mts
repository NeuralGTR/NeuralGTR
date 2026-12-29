import path from "node:path";

import { defineConfig } from "vitest/config";

// ngtr's own modules (cli/) import the web app's code by its `@/` alias, as scripts/build-cli.mjs bundles it.
// `server-only` is an empty module for ngtr, as there (cli/standalone.ts runs the web app's provider code in ngtr).
export default defineConfig({
  // src/mlx-cache.py as text, as the bundles load it.
  plugins: [{ name: "python-as-text", transform: (code, id) => (id.endsWith(".py") ? { code: `export default ${JSON.stringify(code)}`, map: null } : undefined) }],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "../web/src"),
      "server-only": path.resolve(import.meta.dirname, "../web/node_modules/server-only/empty.js"),
    },
  },
});
