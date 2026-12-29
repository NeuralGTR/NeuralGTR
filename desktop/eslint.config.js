import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// Every program is started through src/start.ts, and git in the three places that say how (docs/operations/security.md#starting-programs).
const STARTS = "Start programs through src/start.ts (docs/operations/security.md#starting-programs).";
const GIT = { selector: "CallExpression[arguments.0.value=/^git(\\.exe)?$/i]", message: "Use git() of src/code/tools.ts, which runs it in the project's sandbox." };
const LATER = { selector: "ImportExpression[source.value=/child_process$/]", message: STARTS };
const STILL = { selector: "ImportSpecifier[imported.name=/^(spawn|execFile)Sync$/]", message: "Start it without waiting (spawn, execFile): on Windows a start that waits can freeze the app for ever while a screen reader is on (docs/operations/security.md#starting-programs)." };
const SAY = { selector: "CallExpression[callee.name='say']:not(:function *)", message: "Read this text inside a function: ngtr's language isn't loaded yet when the file is." };

export default tseslint.config(
  { ignores: ["dist/", "build/", "out/", "node_modules/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  {
    files: ["src/**/*.ts", "cli/**/*.ts", "scoreboard/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", { paths: ["node:child_process", "child_process"].map((name) => ({ name, message: STARTS })) }],
      "no-restricted-syntax": ["error", GIT, LATER, STILL],
    },
  },
  {
    // The project's git, the checkpoints', the one for clones and the scoreboard's: each with gitArgs.
    files: ["src/code/tools.ts", "src/code/snapshots.ts", "src/code/references.ts", "scoreboard/run.ts"],
    rules: { "no-restricted-syntax": ["error", LATER, STILL] },
  },
  {
    // ngtr's language loads after its files do, so words read as a file loads would stay English (cli/language.ts).
    files: ["cli/**/*.ts"],
    rules: { "no-restricted-syntax": ["error", GIT, LATER, SAY] },
  },
  { files: ["cli/**/*.test.ts"], rules: { "no-restricted-syntax": ["error", SAY] } },
);
