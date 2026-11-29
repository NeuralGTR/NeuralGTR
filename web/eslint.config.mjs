import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import i18n from "./eslint/no-ui-literals.mjs";

/**
 * Files whose UI text comes from the message catalogs (docs/product/i18n.md#migrated-areas). A file or folder moved
 * onto the catalogs is added here, so new hard-coded words in it fail lint.
 */
export const I18N_FILES = [
  "src/components/chat/composer.tsx",
  "src/components/chat/shortcuts-dialog.tsx",
  "src/components/chat/sidebar.tsx",
  "src/components/chat/update-banner.tsx",
  "src/components/i18n/**",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: I18N_FILES, plugins: { i18n }, rules: { "i18n/no-ui-literals": "error" } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
