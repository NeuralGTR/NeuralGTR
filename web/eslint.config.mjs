import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import i18n from "./eslint/no-ui-literals.mjs";

/**
 * Files whose UI text comes from the message catalogs (docs/product/i18n.md#migrated-areas). A file or folder moved
 * onto the catalogs is added here, so new hard-coded words in it fail lint.
 */
export const I18N_FILES = ["src/app/**/*.tsx", "src/components/**/*.tsx", "src/hooks/**/*.ts"];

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
    // Message declarations next-intl generates from the catalogs (docs/product/i18n.md#typed-keys).
    "**/*.d.json.ts",
  ]),
]);

export default eslintConfig;
