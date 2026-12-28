// The app's page for Python (desktop/src/app-host/python.ts) on the built engine, with a made-up Pyodide instead of the real one, which
// is on the internet: that its worker starts, and that what runs in it reaches Pyodide's folder and nothing else.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { listen, makeAuthority, start, stopAll, until } from "./engine.mjs";
import { bundle } from "./host.mjs";

const HOST = "cdn.jsdelivr.net";
/** "Runs" code by asking for the addresses in it, one a line, and by doing the same in a worker of its own. */
const PYODIDE = `
const asks = async (all) => Promise.all(all.map((url) => fetch(url).then((r) => r.text(), () => "refused")));
const inside = (all) => new Promise((done) => {
  const worker = new Worker("data:text/javascript," + encodeURIComponent("const asks = " + asks + "; asks(" + JSON.stringify(all) + ").then(postMessage)"), { type: "module" });
  worker.onmessage = (e) => done(e.data);
  worker.onerror = () => done(["no worker"]);
});
export const loadPyodide = async ({ indexURL }) => ({
  setStdout() {}, setStderr() {}, async loadPackagesFromImports() {},
  runPythonAsync: async (code) => JSON.stringify([await asks(code.replaceAll("HERE", indexURL).split("\\n")), await inside(code.replaceAll("HERE", indexURL).split("\\n"))]),
});`;

let folder, proxy, authority, its, page;
/** Where the engine asked the proxy to go. */
const asked = [];
before(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-python-"));
  await bundle(path.join(folder, "host.mjs"));
  page = (await import(pathToFileURL(path.join(folder, "host.mjs")).href)).pythonPage;
  authority = makeAuthority();
  its = makeAuthority({ ca: "CA:FALSE", usage: "digitalSignature", limits: [`subjectAltName=DNS:${HOST}`, "extendedKeyUsage=serverAuth"], by: authority });
  const server = https.createServer({ key: readFileSync(its.key), cert: readFileSync(its.cert) }, (q, s) =>
    s.writeHead(200, { "content-type": "text/javascript", "access-control-allow-origin": "*" }).end(q.url.endsWith("/pyodide.mjs") ? PYODIDE : `file ${path.posix.basename(q.url)}`));
  await listen(server);
  // It asks for its password as the app's does, and every name leads to the same server: nothing is refused here.
  const way = http.createServer((q, s) => (asked.push(q.url), s.writeHead(200, { "access-control-allow-origin": "*" }).end("elsewhere")));
  way.on("connect", (q, socket) => {
    socket.on("error", () => undefined);
    if (!q.headers["proxy-authorization"]) return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="ngtr"\r\nContent-Length: 0\r\n\r\n');
    asked.push(q.url);
    const there = net.connect(server.address().port, "127.0.0.1", () => (socket.write("HTTP/1.1 200 OK\r\n\r\n"), there.pipe(socket).pipe(there)));
    there.on("error", () => socket.destroy());
  });
  await listen(way);
  proxy = { address: `127.0.0.1:${way.address().port}`, user: "app", password: "made-up" };
});
after(async () => {
  await stopAll();
  for (const one of [its, authority]) one?.gone();
  rmSync(folder, { recursive: true, force: true });
});

test("Python's worker starts in the engine, and its code reaches Pyodide's folder and nothing else", { timeout: 60_000 }, async () => {
  const engine = start(proxy, { pages: "own", certificates: { trusted: [authority.text], distrusted: [] } });
  await engine.heard("ready");
  engine.tell({ open: { ask: 1, size: { width: 10, height: 10, scale: 1 }, html: page(true) } });
  const { page: of } = await engine.heard("opened");
  const code = ["HEREa.whl", `https://${HOST}/npm/else.js`, "https://other.test/x", "http://site.test/x"].join("\n");
  engine.tell({ say: { page: of, text: JSON.stringify({ id: 7, code }) } });
  const ran = await until("what it printed", () => engine.said.filter((s) => s.said === "message").map((s) => JSON.parse(s.text)).find((m) => m.id === 7), 30_000);
  const reached = ["file a.whl", "refused", "refused", "refused"];
  assert.deepEqual([ran.ok, JSON.parse(ran.output)], [true, [reached, reached]]);
  assert.deepEqual([...new Set(asked)], [`${HOST}:443`]);
});
