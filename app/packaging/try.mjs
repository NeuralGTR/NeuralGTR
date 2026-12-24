// Tries a packaged app: that it opens its window and reaches its host with nothing but its own files.
//   node app/packaging/try.mjs start <program> [words before its options...]
//   node app/packaging/try.mjs update <program> <folder of the newer version's packages> <newer version>
// NGTR_TRY_PAGES=no expects a computer without a web view, where the app starts all the same; otherwise it must draw a page.
// The second serves the packages on this computer, signed with NGTR_UPDATE_SIGNING_KEY, for a program built with that key and
// NGTR_UPDATE_FEED=http://127.0.0.1:47391/latest.json. It gives a changed file first, which must be refused.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const PORT = 47391;
const [what, program, ...more] = process.argv.slice(2);
const data = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-try-")), "data");

/** A computer without Node, and without what this script was started with. */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NODE|npm_|NGTR_|NEURALGTR_)/i.test(k)));
if (process.platform !== "win32") env.PATH = "/usr/bin:/bin";

function run(command, args, minutes = 4) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said += d));
    const late = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${command} ${args.join(" ")} took more than ${minutes} minutes:\n${said}`));
    }, minutes * 60_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(late);
      resolve({ code, said: said.trim() });
    });
  });
}

async function starts(command = program, before = []) {
  const begun = Date.now();
  const { code, said } = await run(command, [...before, "--check", "--data", data]);
  if (code !== 0) {
    const log = path.join(data, "logs", "main.log");
    throw new Error(`It ended with ${code}:\n${said}\n${existsSync(log) ? readFileSync(log, "utf8") : "(no log)"}`);
  }
  const wanted = process.env.NGTR_TRY_PAGES === "no" ? "no" : "yes";
  if (!said.split(/\r?\n/).some((l) => l.startsWith(`pages: ${wanted}`))) throw new Error(`Expected "pages: ${wanted}":\n${said}`);
  console.log(`It opened and reached its host in ${((Date.now() - begun) / 1000).toFixed(1)} s. ${said}`);
}

async function version() {
  const { said } = await run(program, ["--version"]);
  return said.split(" ").pop();
}

/** Serves the packages. `spoil`: with one byte changed. */
function serve(folder, latest, state) {
  const server = http.createServer((req, res) => {
    if (req.url === "/latest.json") return void res.end(latest);
    const file = path.join(folder, path.basename(decodeURIComponent(req.url)));
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": statSync(file).size });
    let first = state.spoil;
    createReadStream(file)
      .on("data", (d) => {
        if (first) d[0] ^= 1;
        first = false;
        res.write(d);
      })
      .on("end", () => res.end());
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

async function updates() {
  const [folder, wanted] = more;
  const before = await version();
  if (before === wanted) throw new Error(`It is ${wanted} already.`);
  const { execFileSync } = await import("node:child_process");
  const latest = execFileSync(process.execPath, [path.join(here, "release.mjs"), folder, `http://127.0.0.1:${PORT}`, "0"]);
  const state = { spoil: true };
  const server = await serve(folder, latest, state);
  try {
    const bad = await run(program, ["--update", "--data", data]);
    if (bad.code === 0 || (await version()) !== before) throw new Error(`A changed file was installed: ${bad.said}`);
    console.log("A changed file is refused.");
    state.spoil = false;
    const good = await run(program, ["--update", "--data", data], 10);
    if (good.code !== 0) throw new Error(`The update failed: ${good.said}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  // On Windows the installer goes on after the app has ended.
  for (let i = 0; (await version().catch(() => null)) !== wanted; i++) {
    if (i === 180) throw new Error(`It is still ${await version()}, not ${wanted}.`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`${before} updated itself to ${wanted}.`);
  await starts();
}

try {
  if (what === "start") await starts(program, more);
  else if (what === "update") await updates();
  else throw new Error("Say start or update.");
} finally {
  // Something it started may take a moment to let go of its files.
  rmSync(path.dirname(data), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
