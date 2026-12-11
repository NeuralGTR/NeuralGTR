import { describe, expect, it } from "vitest";

import { projectChecks } from "./project-checks";

// The contract: the commands come from the project's own files, with its package manager and runner.
describe("projectChecks", () => {
  const pkg = JSON.stringify({ scripts: { dev: "next dev", test: "vitest run", lint: "eslint .", "test:e2e": "playwright test", build: "next build", start: "next start" } });

  it.each<[string, Record<string, string>, string[], string[]]>([
    ["npm", { "package.json": pkg, "package-lock.json": "" }, ["- `npm test` (vitest run)", "- `npm run lint` (eslint .)", "- `npm run test:e2e`", "- `npm run build`"], ["dev", "start"]],
    ["pnpm", { "package.json": pkg, "pnpm-lock.yaml": "" }, ["- `pnpm test`", "- `pnpm lint`"], ["`npm "]],
    ["yarn", { "package.json": pkg, "yarn.lock": "" }, ["- `yarn test`"], ["`npm "]],
    ["bun", { "package.json": pkg, "bun.lock": "" }, ["- `bun run test`"], ["`npm "]],
    ["uv", { "pyproject.toml": "[tool.ruff]\nline-length = 120\n[dependency-groups]\ndev = [\"pytest\", \"mypy\"]\n", "uv.lock": "" }, ["- `uv run pytest`", "- `uv run ruff check .`", "- `uv run ruff format --check .`", "- `uv run mypy .`"], ["poetry"]],
    ["plain pyproject", { "pyproject.toml": "[project]\nname = \"x\"\n" }, [], ["pytest"]],
    ["Cargo", { "Cargo.toml": "[package]\nname = \"x\"\n" }, ["- `cargo test`", "- `cargo clippy --all-targets -- -D warnings`", "- `cargo fmt --check`"], []],
    ["Go", { "go.mod": "module x\n" }, ["- `go test ./...`", "- `go vet ./...`"], []],
    ["Makefile", { Makefile: ".PHONY: test\nCC := gcc\ntest: build\n\tgo test ./...\nbuild:\n\tgo build\ninstall:\n\tcp x /usr/bin\n" }, ["- `make test`", "- `make build`"], ["make install", "make CC"]],
    ["justfile", { justfile: "lint:\n  ruff check .\nrelease version:\n  echo {{version}}\n" }, ["- `just lint`"], ["release"]],
  ])("%s", (_name, files, has, hasNot) => {
    const out = projectChecks(files) ?? "";
    for (const line of has) expect(out).toContain(line);
    for (const word of hasNot) expect(out).not.toContain(word);
  });

  it("returns null for a project with nothing to run, and survives a broken package.json", () => {
    expect(projectChecks({})).toBeNull();
    expect(projectChecks({ "package.json": "{ not json" })).toBeNull();
  });
});
