// The engine's pages in the app's window: the app's own window code (crates/ngtr-native/examples/engine_host.rs, without a screen),
// its real host and the built engine. A person opens a dev server's page, presses, types and leaves it.
//   (cd ../../desktop && npm run build) && (cd .. && cargo build -p ngtr-native --example engine_host)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { program as engine } from "./engine.mjs";

const desktop = path.resolve(import.meta.dirname, "../../../desktop");
const window = path.resolve(import.meta.dirname, `../../target/debug/examples/engine_host${process.platform === "win32" ? ".exe" : ""}`);

const PAGE = `<!doctype html><title>Shop</title><style>
  body { margin: 0; height: 3000px; background: rgb(230 160 30) } button, input { position: absolute; left: 10px; width: 180px; height: 40px; border: 0; padding: 0 }
  button { top: 10px; background: white } input { top: 60px; font-size: 20px }</style>
  <button onclick="this.style.background = 'rgb(20 120 200)'; document.title = 'Pressed'"></button><input oninput="document.title = 'Wrote ' + value">
  <script>addEventListener("scroll", () => (document.title = "Scrolled"), { once: true })</script>`;

const BUSY = `<!doctype html><script>let n = 0; setInterval(() => { for (let i = 0; i < 200; i++) (document.title = "Busy " + ++n), console.log("x".repeat(3000)); }, 0)</script>`;

test("a person uses a page of the engine in the app's window", { timeout: 110_000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-window-"));
  const at = (name) => path.join(folder, name);
  const server = http.createServer((q, s) => s.writeHead(200, { "content-type": "text/html" }).end(q.url === "/busy" ? BUSY : PAGE));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  });
  for (const f of ["home", "data", "project"]) fs.mkdirSync(at(f));
  fs.writeFileSync(at("project/index.html"), "<title>mine</title>");
  // The real host, beside a stand-in for the bundled web app, which the browser asks nothing.
  for (const f of fs.readdirSync(path.join(desktop, "dist"))) if (/^app-host.*js$/.test(f)) fs.cpSync(path.join(desktop, "dist", f), at(`dist/${f}`));
  fs.cpSync(path.join(desktop, "build/agent-host"), at("build/agent-host"), { recursive: true });
  fs.mkdirSync(at("build/web"), { recursive: true });
  fs.writeFileSync(at("build/web/server.js"), `require("node:http").createServer((_req, res) => res.end("{}")).listen(Number(process.env.PORT), "127.0.0.1");`);
  fs.writeFileSync(at("package.json"), `{ "type": "commonjs" }`);
  fs.writeFileSync(at("dist/package.json"), `{ "type": "module" }`);
  // It ends at once, as in a crash, when the file is there.
  fs.writeFileSync(at("host.mjs"), `import fs from "node:fs";
setInterval(() => fs.existsSync(${JSON.stringify(at("stop"))}) && process.kill(process.pid, "SIGKILL"), 100).unref();
await import(${JSON.stringify(pathToFileURL(at("dist/app-host.js")).href)});`);

  const child = spawn(window, [process.execPath, at("host.mjs"), at("data"), at("project"), at("stop"), engine, `localhost:${server.address().port}`], {
    env: { ...process.env, HOME: at("home"), NEURALGTR_BROWSER_ENGINE: "on" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const from of [child.stdout, child.stderr]) from.on("data", (d) => (said += d));
  const late = setTimeout(() => child.kill(), 100_000);
  const code = await new Promise((done) => child.on("close", done));
  clearTimeout(late);
  if (process.env.NGTR_TRIAL_TELL) console.log(said);
  assert.equal(code, 0, said);
  assert.match(said, /^ended$/m);
});
