// Builds the web app (../web) as a Next.js standalone server and copies it to build/web, which the
// desktop app runs in a utility process (src/main.ts) and bundles as a resource (forge.config.js).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { withoutSite } from "./without-site.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..", "..", "web");
const out = path.resolve(here, "..", "build", "web");

// npm is npm.cmd on Windows, which runs only through a shell.
execFileSync("npm", ["run", "build"], { cwd: web, stdio: "inherit", env: { ...process.env, NEXT_OUTPUT: "standalone", NEXT_IMAGES_UNOPTIMIZED: "1", NEXT_SKIP_PROXY_URL_NORMALIZE: "1", NEXT_KEEP_CACHE_IN_MEMORY: "1" }, shell: process.platform === "win32" });

const standalone = path.join(web, ".next", "standalone");
if (!existsSync(path.join(standalone, "server.js"))) throw new Error(`No standalone server at ${standalone}`);
// The server must never write its page cache into the installed app: that breaks the app's signature
// (docs/product/desktop.md#nothing-is-written-into-the-app). The standalone server carries its settings in server.js.
if (!/"isrFlushToDisk":\s*false/.test(readFileSync(path.join(standalone, "server.js"), "utf8"))) throw new Error("The web build would write its page cache into the app (isrFlushToDisk)");
rmSync(out, { recursive: true, force: true });
// Next links some packages (.next/node_modules/pg-<hash>) by absolute path into this checkout: copy what they
// point to, or the app only runs on the machine that built it (and fails `codesign --verify --strict`).
cpSync(standalone, out, { recursive: true, dereference: true });
// The standalone output leaves out static assets and public/; the server expects them next to it.
cpSync(path.join(web, ".next", "static"), path.join(out, ".next", "static"), { recursive: true });
cpSync(path.join(web, "public"), path.join(out, "public"), { recursive: true });
withoutSite(out);
// sharp is native code for this machine's processor only, and unused with images unoptimized: without it the same
// files serve the x64 and arm64 apps.
rmSync(path.join(out, "node_modules", "@img"), { recursive: true, force: true });
rmSync(path.join(out, "node_modules", "sharp"), { recursive: true, force: true });
// Never ship local development data that the tracer may have picked up.
rmSync(path.join(out, ".data"), { recursive: true, force: true });
rmSync(path.join(out, ".env"), { force: true });
rmSync(path.join(out, ".env.local"), { force: true });
console.log(`web app -> ${out}`);
