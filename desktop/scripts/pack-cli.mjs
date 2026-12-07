// The npm package for `ngtr` (docs/product/desktop.md#installing-ngtr-from-npm): builds build/cli/ngtr.cjs, puts it in
// build/ngtr-package/ with its own package.json and README, and packs it with `npm pack` into
// build/neuralgtr-ngtr-<version>.tgz. The bundle is one file with no dependencies, so the package has none either.
// Publishing it (`npm publish --access public ./build/neuralgtr-ngtr-<version>.tgz`) is the owner's step.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const app = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "build", "ngtr-package");

execFileSync(process.execPath, [path.join(here, "build-cli.mjs")], { stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(path.join(root, "build", "cli", "ngtr.cjs"), path.join(out, "ngtr.cjs"));
// Packed on Windows, the package carries the command sandbox for this processor (`npm run sandbox` first;
// docs/product/desktop.md#the-sandbox-on-windows), which ngtr looks for beside itself.
const helper = path.join(root, "build", "bin", "ngtr-sandbox.exe");
const withHelper = existsSync(helper);
if (withHelper) copyFileSync(helper, path.join(out, "ngtr-sandbox.exe"));

writeFileSync(
  path.join(out, "package.json"),
  `${JSON.stringify(
    {
      name: "@neuralgtr/ngtr",
      version: app.version,
      description: "NeuralGTR Code in a terminal: the coding agent of the NeuralGTR app, in the folder you start it in",
      bin: { ngtr: "ngtr.cjs" },
      files: ["ngtr.cjs", "README.md", ...(withHelper ? ["ngtr-sandbox.exe"] : [])],
      engines: { node: ">=22" },
      license: app.license,
      author: app.author,
      // npm's package page links these, and provenance (publishing from CI) checks the repository.
      homepage: "https://neuralgtr.com",
      repository: { type: "git", url: "git+https://github.com/NeuralGTR/NeuralGTR.git", directory: "desktop" },
      bugs: "https://github.com/NeuralGTR/NeuralGTR/issues",
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  path.join(out, "README.md"),
  `# ngtr

NeuralGTR Code in a terminal. It runs the NeuralGTR coding agent in the folder it is started in, with the same tools,
approvals, sandbox and checkpoints as the desktop app, and talks to a NeuralGTR server for the models.

\`\`\`bash
npm install -g @neuralgtr/ngtr
ngtr --server http://127.0.0.1:3000      # the full-screen interface
ngtr -p "fix the failing test"           # one task, the reply on stdout
ngtr --help
\`\`\`

Needs Node 22 or later.
`,
);
const tgz = execFileSync("npm", ["pack", "--silent", "--pack-destination", path.join(root, "build")], { cwd: out, encoding: "utf8", shell: process.platform === "win32" }).trim();
console.log(`ngtr package -> build/${tgz}`);
