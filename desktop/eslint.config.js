import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "build/", "out/", "node_modules/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  {
    // ngtr's language loads after its files do, so words read as a file loads would stay English (cli/language.ts).
    files: ["cli/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", { selector: "CallExpression[callee.name='say']:not(:function *)", message: "Read this text inside a function: ngtr's language isn't loaded yet when the file is." }],
    },
  },
);
