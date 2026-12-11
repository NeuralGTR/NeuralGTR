/**
 * The project's own checks (docs/product/desktop.md#project-checks): the commands that test, lint, type-check, format
 * and build it, read from its config files, so the agent runs the project's real commands instead of guessing
 * (`npm test` in a pnpm project, `pytest` without `uv run`). Put in Code's system prompt beside the project map.
 *
 * Pure: the desktop app reads the files (desktop/src/code/tools.ts `projectChecks`) and passes their text here. Only
 * the files at the project's root are read; AGENTS.md, when it names commands, wins (the prompt says so).
 */

/** The files read, at the project's root. Lock files only count by being there. */
export const CHECK_FILES = [
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "deno.json",
  "deno.jsonc",
  "Makefile",
  "makefile",
  "justfile",
  "Justfile",
  "pyproject.toml",
  "uv.lock",
  "poetry.lock",
  "Cargo.toml",
  "go.mod",
] as const;

/** Script, target and task names that are checks or builds. */
const CHECK_NAME = /^(test|tests|unit|e2e|integration|lint|lint:[\w:-]+|test:[\w:-]+|check|check:[\w:-]+|typecheck|type-check|types|tsc|format|fmt|format:check|prettier|build|ci|verify|validate|clippy|vet)$/i;
const MAX_LINES = 16;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Names of Makefile or justfile targets that look like checks, in file order. */
function targets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^([A-Za-z][\w:-]*)(?:[ \t][^:=\n]*)?:(?!=)/gm)) if (CHECK_NAME.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out;
}

function parseJson(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    // deno.jsonc may have comments.
    const v: unknown = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The checks as prompt lines (`- \`pnpm test\` (vitest run)`), or null when nothing was found. `files`: each file of
 * CHECK_FILES that exists, by name, with its text ("" is fine for lock files).
 */
export function projectChecks(files: Partial<Record<(typeof CHECK_FILES)[number], string>>): string | null {
  const lines: string[] = [];
  const add = (cmd: string, what?: string) => {
    if (lines.length < MAX_LINES && !lines.some((l) => l.startsWith(`- \`${cmd}\``))) lines.push(`- \`${cmd}\`${what ? ` (${clip(what.replace(/\s+/g, " ").trim(), 90)})` : ""}`);
  };

  const pkg = parseJson(files["package.json"]);
  const scripts = pkg?.scripts && typeof pkg.scripts === "object" ? (pkg.scripts as Record<string, unknown>) : {};
  const pm =
    "bun.lock" in files || "bun.lockb" in files
      ? "bun"
      : "pnpm-lock.yaml" in files
        ? "pnpm"
        : "yarn.lock" in files
          ? "yarn"
          : typeof pkg?.packageManager === "string"
            ? pkg.packageManager.split("@")[0]
            : "npm";
  for (const [name, body] of Object.entries(scripts)) {
    if (!CHECK_NAME.test(name) || typeof body !== "string") continue;
    // `npm test` and `yarn test` need no `run`; npm needs it for anything else, the others take the bare name.
    const cmd = pm === "npm" ? (name === "test" ? "npm test" : `npm run ${name}`) : pm === "bun" ? `bun run ${name}` : `${pm} ${name}`;
    add(cmd, body);
  }

  const deno = parseJson(files["deno.json"] ?? files["deno.jsonc"]);
  if (deno) {
    const tasks = deno.tasks && typeof deno.tasks === "object" ? (deno.tasks as Record<string, unknown>) : {};
    for (const [name, body] of Object.entries(tasks)) if (CHECK_NAME.test(name)) add(`deno task ${name}`, typeof body === "string" ? body : undefined);
    add("deno test");
    add("deno lint");
    add("deno fmt --check");
  }

  for (const name of ["Makefile", "makefile"] as const) if (files[name]) for (const t of targets(files[name]!)) add(`make ${t}`);
  for (const name of ["justfile", "Justfile"] as const) if (files[name]) for (const t of targets(files[name]!)) add(`just ${t}`);

  const py = files["pyproject.toml"];
  if (py !== undefined) {
    const run = "uv.lock" in files ? "uv run " : "poetry.lock" in files ? "poetry run " : "";
    if (/\bpytest\b/.test(py)) add(`${run}pytest`);
    if (/\bruff\b/.test(py)) {
      add(`${run}ruff check .`);
      add(`${run}ruff format --check .`);
    }
    if (/\bmypy\b/.test(py)) add(`${run}mypy .`);
    if (/\b(based)?pyright\b/.test(py)) add(`${run}${/\bbasedpyright\b/.test(py) ? "basedpyright" : "pyright"}`);
  }

  if (files["Cargo.toml"] !== undefined) {
    add("cargo test");
    add("cargo clippy --all-targets -- -D warnings");
    add("cargo fmt --check");
  }

  if (files["go.mod"] !== undefined) {
    add("go test ./...");
    add("go vet ./...");
    add("gofmt -l .");
  }

  return lines.length ? lines.join("\n") : null;
}
