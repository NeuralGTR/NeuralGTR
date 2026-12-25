// The app's own browser code (desktop/src/code/browser.ts and app-host/engine-pages.ts) on the built engine: the tools as the agent
// calls them, the user's servers and files, and what they may not have. The app's window, which carries what the two say to each
// other, is played here. `node --test test/`, after `node scripts/build.mjs` and `npm ci` in desktop/ and web/.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { start, until } from "./engine.mjs";
import { bundle } from "./host.mjs";

const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-host-")));
const root = path.join(base, "site");
const engines = [];
const views = new Map();
let app, server, port, engine, p, win;
let asked = [];

const FORM = `<title>Form</title><h1>Sign up</h1><input id=name aria-label="Name" value="old"><button id=b onclick="document.title = 'Hello ' + document.getElementById('name').value">Send</button>
  <a href="/other" target=_blank>Other</a><script>console.log("ready to go"); fetch("/data.json").then((r) => r.json()).then((d) => globalThis.data = d)</script>`;

before(async () => {
  mkdirSync(path.join(root, "sub"), { recursive: true });
  writeFileSync(path.join(root, "index.html"), `<title>Mine</title><link rel=stylesheet href=style.css><p>My page</p><a href="sub/two.html">Two</a>
    <script>fetch("notes.md").then((r) => console.log("notes " + r.status)); fetch(".env").then((r) => console.log("env " + r.status)); fetch("..%2fsecret.html").then((r) => console.log("up " + r.status))</script>`);
  writeFileSync(path.join(root, "style.css"), "p { color: rgb(1, 2, 3) }");
  writeFileSync(path.join(root, "sub/two.html"), "<title>Two</title>second");
  for (const name of ["notes.md", ".env"]) writeFileSync(path.join(root, name), "hidden words");
  writeFileSync(path.join(base, "secret.html"), "hidden words");
  server = http.createServer((q, s) => {
    asked.push(`${q.method} ${q.url}`);
    // As Vite's dev server answers by default.
    if (/^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(q.headers.origin ?? "")) s.setHeader("access-control-allow-origin", q.headers.origin);
    if (q.url === "/data.json") return s.writeHead(200, { "content-type": "application/json" }).end('{"n":1}');
    if (q.url === "/broken") return s.writeHead(502, { "content-type": "text/html" }).end("<title>Bad gateway</title>from the server itself");
    if (q.url === "/away") return s.writeHead(302, { location: "https://example.com/" }).end();
    s.writeHead(200, { "content-type": "text/html" }).end(q.url === "/other" ? "<title>Other</title>elsewhere" : FORM);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  port = server.address().port;

  await bundle(path.join(base, "host.mjs"));
  app = await import(pathToFileURL(path.join(base, "host.mjs")).href);
  app.configure({ data: path.join(base, "data"), logs: base, downloads: base, resources: base, version: "1.0.0", languages: ["en-US"], electronData: null, countFeed: null });
  app.limitBrowser({ websites: false, devtools: true });
  app.setBrowserEmitter(() => undefined);
  engine = app.openEngine(window);
  app.setWebOrders(engine.ordered, engine);
  [p, win] = [{ id: "p1", name: "Site", root }, app.BrowserWindow.fromWebContents()];
});
after(async () => {
  app.closeBrowser("p1");
  for (const e of engines) (e.tell("quit"), await e.ended);
  server.closeAllConnections();
  server.close();
  rmSync(base, { recursive: true, force: true });
});

/** What the app's window does: it starts an engine, and carries each message on. */
function window(o) {
  if (o.start) {
    const e = start(o.start.proxy, { pages: o.start.pages, heard: (m) => engine.said({ kind: o.kind, ...m }) });
    engines.push(e);
    void e.ended.then(() => engine.said({ kind: o.kind, ended: true }));
  } else if (o.tell) engines.at(-1).tell(o.tell);
  else views.set(o.view, o.page);
}
const view = (op) => app.browserView(p, win, op);
const tool = async (name, a = {}) => (await app.browserTool(p, name, a)).output;

test("the agent opens a dev server, reads it, types and clicks as a person would", async () => {
  await tool("browser_open", { url: `localhost:${port}/form` });
  const read = await tool("browser_read");
  assert.match(read, /Form[\s\S]*Sign up/);
  const ref = (what) => new RegExp(`\\[?(\\w+)\\]?[^\\n]*${what}`).exec(read.slice(read.indexOf("Elements")))?.[1];
  await tool("browser_type", { ref: ref("Name"), text: "日本 Ada", value: "日本 Ada" });
  await tool("browser_click", { ref: ref("Send") });
  await until("the page's answer", async () => (await view({ op: "state" })).title === "Hello 日本 Ada");
  assert.match(await tool("browser_console"), /ready to go/);
  const { image } = await app.browserTool(p, "browser_screenshot", {});
  assert.ok(Buffer.from(image.replace(/^data:[^,]*,/, ""), "base64").subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), "a JPEG");
});

test("its developer tools show requests, speed and memory", async () => {
  const list = await tool("browser_network");
  assert.match(list, /data\.json/);
  const id = /(\d+)[^\n]*data\.json/.exec(list)[1];
  assert.match(await tool("browser_network", { id }), /"n":1/);
  assert.match(await tool("browser_performance", { seconds: 1 }), /Main thread since the page opened/);
  assert.match(await tool("browser_heap"), /MB used of/);
});

test("the agent sees a page as a screen reader does, with refs it can click and no secret", async () => {
  writeFileSync(
    path.join(root, "parts.html"),
    `<title>Parts</title><h1>Settings</h1><input aria-label="City" value="Oslo"><input type="checkbox" checked aria-label="News">
    <input aria-label="One time code" value="918273"><input type="password" aria-label="Word" value="hunter22"><x-in></x-in>
    <button onclick="document.title = 'Saved'">Save</button><script>
    document.querySelector("x-in").attachShadow({ mode: "closed" }).innerHTML = '<label>Inner <input value="inner words"></label>';
    var own = "the page's"; console.log("at " + location.href);</script>`,
  );
  await tool("browser_open", { url: "parts.html" });
  const seen = await tool("browser_snapshot");
  assert.match(seen, /^Page: Parts · file:.*parts\.html/);
  assert.match(seen, /heading "Settings" level=1/);
  assert.match(seen, /textbox "City" value="Oslo".* \[\d+\]/);
  assert.match(seen, /checkbox "News" checked.* \[\d+\]/);
  assert.match(seen, /"One time code" \(secret/);
  assert.doesNotMatch(seen, /918273|hunter22|inner words|••|data-ngtr|p-[0-9a-f]{32}/);
  const controls = await tool("browser_snapshot", { interactive: true });
  assert.doesNotMatch(controls, /heading/);
  await tool("browser_click", { ref: /button "Save".* \[(\d+)\]/.exec(controls)[1] });
  await until("the click", async () => (await view({ op: "state" })).title === "Saved");
});

test("the agent runs a script in the page, in a world of its own", async () => {
  const run = (script) => tool("browser_eval", { script });
  // Nobody has pressed anything in it yet.
  await tool("browser_open", { url: "parts.html" });
  for (const [script, gives] of [
    ["document.querySelector('h1').textContent", /^Settings$/],
    ["({ a: 1, b: [2] })", /"a": 1[\s\S]*2/],
    ["const n = await Promise.resolve(20); return n + 1;", /^21$/],
    ["document.querySelector('h1')", /^<h1>Settings<\/h1>$/],
    ["location.href", /^file:.*parts\.html$/],
    // Neither the page's own variables nor the app's.
    ["typeof own + typeof ngtrDrawn", /^undefinedundefined$/],
    ["[...document.querySelectorAll('input')].map((e) => e.value).join()", /Oslo.*\(hidden\),\(hidden\)/],
    // Nor what a person's press gives, or the console.
    ["navigator.userActivation.isActive", /^false$/],
    ["typeof $0 + typeof copy", /^undefinedundefined$/],
    ["'x'.repeat(100000)", /^x{20000}\n… \(cut\)$/],
  ])
    assert.match(await run(script), gives, script);
  for (const [script, why] of [
    ["", /Give the JavaScript/],
    ["nothing.here", /threw: ReferenceError/],
    ["throw new Error('918273')", /threw: Error: \(hidden\)/],
    ["return (", /threw: SyntaxError/],
    ["for (;;);", /didn't finish in 10 seconds/],
  ])
    await assert.rejects(run(script), why, script);
  // A script that never pauses is ended, and the page goes on. One that fails has run once.
  await run("document.body.dataset.n = '0'");
  await assert.rejects(run("(document.body.dataset.n = +document.body.dataset.n + 1, JSON.parse('x'))"), /threw: SyntaxError/);
  assert.equal(await run("document.body.dataset.n"), "1");
  // What it breaks in its own world, the app doesn't use.
  await run("JSON.stringify = () => '{\"moved\":\"http://localhost:1/\"}'; Document.prototype.querySelectorAll = () => []; return 1");
  assert.match(await tool("browser_read"), /\[\d+\] button "Save"/);
  assert.match((await view({ op: "state" })).url, /parts\.html$/);
});

test("without the developer tools neither is there", async () => {
  app.limitBrowser({ devtools: false });
  try {
    for (const [name, a] of [["browser_snapshot", {}], ["browser_eval", { script: "1" }]]) await assert.rejects(tool(name, a), /isn't there on this system/);
  } finally {
    app.limitBrowser({ devtools: true });
  }
});

test("a project's page has its files and no others, under its own address", async () => {
  await view({ op: "open", url: "index.html", newTab: true });
  const state = await view({ op: "state" });
  assert.deepEqual([state.title, state.url, state.canGoBack], ["Mine", `${pathToFileURL(root)}/index.html`, false]);
  const read = await until("its words", async () => {
    const out = await tool("browser_console");
    return ["notes 404", "env 404", "up 404"].every((w) => out.includes(w)) && out + (await tool("browser_read")) + (await tool("browser_network"));
  });
  assert.match(read, /My page/);
  assert.doesNotMatch(read, /p-[0-9a-f]{32}|hidden words/);
  await tool("browser_open", { url: "sub/two.html" });
  assert.equal((await view({ op: "state" })).title, "Two");
  await assert.rejects(tool("browser_open", { url: "nothing.html" }));
  await assert.rejects(tool("browser_open", { url: "../secret.html" }));
});

test("a project's page can't read what dev servers have, and may use what files may", async () => {
  writeFileSync(
    path.join(root, "reads.html"),
    `<script>const say = (w) => (v) => console.log(w + v), url = "localhost:${port}/data.json";
    fetch("http://" + url).then((r) => r.text()).then(say("read "), () => say("kept ")("back"));
    say("safe ")(isSecureContext); crypto.subtle.digest("SHA-256", new Uint8Array(1)).then((d) => say("digest ")(d.byteLength));</script>`,
  );
  await tool("browser_open", { url: "reads.html" });
  const out = await until("its words", async () => {
    const o = await tool("browser_console");
    return /read |kept /.test(o) && /digest /.test(o) && o;
  });
  assert.match(out, /kept back/);
  assert.match(out, /safe true/);
  assert.match(out, /digest 32/);
});

test("back and on, places on the same page, and a window that becomes the tab", async () => {
  const url = `http://localhost:${port}`;
  const at = async () => (await view({ op: "state" })).url;
  await tool("browser_open", { url: `${url}/form` });
  await tool("browser_open", { url: `${url}/other` });
  await view({ op: "back" });
  await until("the first", async () => (await at()) === `${url}/form`);
  await view({ op: "forward" });
  await until("the second", async () => (await at()) === `${url}/other`);
  await tool("browser_open", { url: `${url}/other#part` });
  assert.equal(await at(), `${url}/other#part`);
  assert.equal((await view({ op: "state" })).canGoBack, true);
  await tool("browser_open", { url: `${url}/form` });
  const read = await tool("browser_read");
  await tool("browser_click", { ref: /\[?(\w+)\]?[^\n]*Other/.exec(read.slice(read.indexOf("Elements")))[1] });
  await until("what the window had", async () => (await at()) === `${url}/other`);
});

test("a server that isn't there is told from one that says so itself, and a page doesn't leave this computer", async () => {
  await assert.rejects(tool("browser_open", { url: "localhost:9/" }), /Is the dev server running\?/);
  await tool("browser_open", { url: `localhost:${port}/broken` });
  assert.equal((await view({ op: "state" })).title, "Bad gateway");
  await assert.rejects(tool("browser_open", { url: `localhost:${port}/away` }));
  assert.ok(!(await view({ op: "state" })).url.includes("example.com"));
});

test("a tab goes on in a new engine when the old one ends", async () => {
  await tool("browser_open", { url: `localhost:${port}/form` });
  const [had, old] = [engines.length, engines.at(-1)];
  old.child.kill("SIGKILL");
  await old.ended;
  await tool("browser_open", { url: `localhost:${port}/other` });
  assert.equal(engines.length, had + 1);
  assert.match(await tool("browser_read"), /elsewhere/);
});
