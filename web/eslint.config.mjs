import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import i18n from "./eslint/no-ui-literals.mjs";

/**
 * Files whose UI text comes from the message catalogs (docs/product/i18n.md#migrated-areas). A file or folder moved
 * onto the catalogs is added here, so new hard-coded words in it fail lint.
 */
export const I18N_FILES = ["src/app/**/*.tsx", "src/components/**/*.tsx", "src/hooks/**/*.ts"];
/**
 * Not yet: use-chat.ts and use-chat-skills.ts hold default chat titles and skill argument hints that are stored or
 * shared with lib/ code, and use-desktop-account.ts the Your data switches' words (docs/product/i18n.md#still-hard-coded).
 */
const I18N_PENDING = [
  "src/hooks/use-chat.ts",
  "src/hooks/use-chat-skills.ts",
  "src/hooks/use-desktop-account.ts",
  "src/components/chat/screen-control-settings.tsx",
  "src/components/chat/search-backend-settings.tsx",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: I18N_FILES, ignores: I18N_PENDING, plugins: { i18n }, rules: { "i18n/no-ui-literals": "error" } },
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
