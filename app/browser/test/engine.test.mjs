// The built engine as the app uses it: what it shows, what it answers, and what it refuses. `node --test test/`, after
// `node scripts/build.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";

import { start, startProxy, startTrap, until, wait } from "./engine.mjs";

const PAGES = {
  "/red": "<body style='margin:0;background:rgb(255,0,0)'>",
  "/type": "<body style='margin:0'><input id=t style='width:200px;height:40px'><a href=/red style='position:absolute;left:0;top:100px;width:100px;height:50px;display:block'>go</a>",
  "/menu": "<body style='margin:0;background:rgb(0,0,255)'><select style='width:100px;height:30px'><option>1<option>2<option>3<option>4<option>5<option>6</select>",
  "/ask": `<body style='margin:0;height:100vh' onclick='todo()'>press<input type=file id=f hidden><script>function todo(){}</script>`,
};
const site = (url, s) => {
  if (url.pathname === "/file.zip") return s.writeHead(200, { "content-type": "application/zip", "content-disposition": "attachment" }).end("PK");
  if (url.pathname === "/private") return s.writeHead(401, { "www-authenticate": 'Basic realm="x"' }).end("no");
  s.writeHead(200, { "content-type": "text/html" }).end(PAGES[url.pathname] ?? "");
};
const at = (path) => `http://site.test${path}`;

let proxy, trap, e;
before(async () => {
  [proxy, trap] = [await startProxy(site), await startTrap()];
  e = start(proxy, { args: ["--remote-debugging-port=0", "--no-proxy-server", "--no-sandbox"] });
  await e.heard("ready");
});
after(async () => {
  e.tell("quit");
  await e.ended;
  proxy.stop();
  trap.stop();
});

test("Chromium asks nobody for anything by itself", async () => {
  // Its own errands came within the first seconds after the start and after the first page.
  await e.open();
  await wait(6000);
  assert.deepEqual(proxy.asked, []);
});

test("a page is drawn as large as it was asked for, and again when that changes", async () => {
  const page = await e.open(at("/red"));
  await until("a red picture", () => e.color(page, 399, 299) === "255,0,0");
  e.tell({ size: { page, size: { width: 900, height: 700, scale: 2 } } });
  await until("the larger picture", () => e.pictures.get(page).width === 900 && e.color(page, 899, 699) === "255,0,0");
  assert.equal(await e.js(page, "[innerWidth, innerHeight, devicePixelRatio].join()"), "450,350,2");
});

test("clicks and letters reach the page, and the pointer's shape comes back", async () => {
  const page = await e.open(at("/type"));
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 20);
  await e.tools(page, "Input.insertText", { text: "héllo 日本" });
  assert.equal(await e.js(page, "t.value"), "héllo 日本");
  assert.equal((await e.heard("writes", page)).on, true);
  e.tell({ compose: { page, text: "にほ", from: 2, to: 2 } });
  await until("what is being composed", async () => (await e.js(page, "t.value")) === "héllo 日本にほ");
  const caret = await e.heard("caret", page);
  assert.ok(caret.x > 40 && caret.x < 200 && caret.y < 40, JSON.stringify(caret));
  e.tell({ write: { page, text: "日本" } });
  await until("what was chosen", async () => (await e.js(page, "t.value")) === "héllo 日本日本");
  await e.tools(page, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 50, y: 120 });
  await until("the hand", () => e.said.some((s) => s.page === page && s.shape === "pointer"));
});

test("an open menu of a page is in its picture until it closes", async () => {
  const page = await e.open(at("/menu"));
  await until("the page", () => e.color(page, 50, 100) === "0,0,255");
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 15);
  await until("the menu", () => e.color(page, 50, 100) !== "0,0,255");
  for (const type of ["keyDown", "keyUp"]) await e.tools(page, "Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until("the page without it", () => e.color(page, 50, 100) === "0,0,255");
});

test("this computer's own servers are asked for through the proxy only", async () => {
  const page = await e.open(at("/red"));
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    await e.js(page, `fetch("http://${host}:${trap.port}/x", { mode: "no-cors" }).then(() => 1, () => 0)`);
    await e.js(page, `new Promise((r) => { const w = new WebSocket("ws://${host}:${trap.port}/"); w.onerror = w.onopen = r; })`);
    await until(`${host} at the proxy`, () => proxy.asked.some((u) => u.includes(`${host}:${trap.port}`)));
  }
  assert.equal(trap.reached.length, 0);
});

test("downloads, files, devices, permissions, and a website's password are refused", async () => {
  const page = await e.open("http://site.localhost/ask");
  const refused = (what) => until(`the refusal of ${what}`, () => e.said.some((s) => s.page === page && s.said === "refused" && s.what === what));
  await e.js(page, "todo = () => f.click(), 1");
  await e.press(page, 50, 50);
  await refused("files");
  assert.notEqual(await e.js(page, "navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'given', (e) => e.name)"), "given");
  await refused("devices");
  assert.equal(await e.js(page, "new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('given'), (e) => r(e.code)))"), 1);
  assert.notEqual(await e.js(page, "Notification.requestPermission()"), "granted");
  await refused("permission");
  await e.js(page, "fetch('/private').then((r) => r.status)");
  await refused("password");
  await e.js(page, "location = '/file.zip', 1");
  await refused("download");
});

test("what a page stores is on no disk", async () => {
  // `caches` is only there on an address that counts as safe.
  const page = await e.open("http://site.localhost/red");
  await e.js(
    page,
    `(async () => {
      document.cookie = "c=kept-by-page; max-age=9999";
      localStorage.k = "kept-by-page";
      await (await caches.open("x")).put("/x", new Response("kept-by-page"));
      const db = await new Promise((r, no) => { const q = indexedDB.open("x"); q.onupgradeneeded = () => q.result.createObjectStore("s"); q.onsuccess = () => r(q.result); q.onerror = () => no(q.error); });
      await new Promise((r, no) => { const t = db.transaction("s", "readwrite"); t.objectStore("s").put("kept-by-page", "k"); t.oncomplete = r; t.onerror = () => no(t.error); });
    })()`,
  );
  assert.equal(await e.js(page, "caches.match('/x').then((r) => r.text()).then((t) => [document.cookie, localStorage.k, t].join())"), "c=kept-by-page,kept-by-page,kept-by-page");
  // Chromium writes such things down after a while.
  await wait(2000);
  const files = readdirSync(e.folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  assert.ok(files.length, "Chromium's own files are there");
  for (const f of files) {
    const bytes = readFileSync(path.join(f.parentPath, f.name));
    // Nor which website it was.
    for (const secret of ["kept-by-page", "site.localhost", "site.test"]) assert.ok(!bytes.includes(secret) && !bytes.includes(Buffer.from(secret, "utf16le")), `${secret} in ${f.name}`);
  }
  assert.equal(statSync(path.join(e.folder, "chrome_debug.log"), { throwIfNoEntry: false })?.size ?? 0, 0, "Chromium's log is empty");
});

test("a window opens only when somebody pressed, and is one more page", async () => {
  const page = await e.open(at("/ask"));
  assert.equal(await e.js(page, "open('/red') === null"), true);
  await e.js(page, "todo = () => { window.other = open('/red'); }, 1");
  await e.press(page, 50, 50);
  const { page: other, ask } = await until("the window", () => e.said.find((s) => s.said === "opened" && s.by === page));
  assert.equal(ask, null);
  await until("its picture", () => e.color(other, 10, 10) === "255,0,0");
  await e.js(page, "other.close(), 1");
  await e.heard("closed", other);
});

test("a page whose process ends says so, and can be loaded again", async () => {
  const page = await e.open(at("/type"));
  e.tools(page, "Page.crash").catch(() => undefined);
  await e.heard("crashed", page);
  await e.tools(page, "Page.navigate", { url: at("/red") });
  await until("the page again", () => e.color(page, 5, 5) === "255,0,0");
});

test("an order that makes no sense changes nothing, and isn't repeated", async () => {
  e.tell("secret nonsense");
  e.tell({ close: { page: 9999 } });
  const page = await e.open(at("/red"));
  assert.equal(await e.js(page, "1 + 1"), 2);
  assert.doesNotMatch(e.errors(), /secret/);
});

test("it opens no port, whatever its command line says, and its pages are in a sandbox", () => {
  const all = execFileSync("ps", ["-axo", "pid=,ppid=,command="]).toString().split("\n").map((l) => l.trim().split(/\s+/)).filter(([pid, parent]) => [pid, parent].includes(String(e.child.pid)));
  assert.ok(all.length > 3, "its processes were found");
  let ports = "";
  try {
    ports = execFileSync("lsof", ["-nP", "-a", "-p", all.map(([pid]) => pid).join(), "-iTCP", "-sTCP:LISTEN"]).toString();
  } catch {
    // lsof fails when there is none.
  }
  assert.equal(ports, "");
  const pages = all.filter((l) => l.includes("--type=renderer"));
  assert.ok(pages.length);
  for (const l of pages) assert.ok(!l.includes("--no-sandbox"), l.join(" "));
});

test("it ends when the app is gone", async () => {
  const other = start(proxy);
  await other.heard("ready");
  await other.open(at("/red"));
  other.child.stdin.end();
  assert.equal(await Promise.race([other.ended, wait(8000).then(() => "still there")]), 0);
});

test("it doesn't start without a proxy on this computer", async () => {
  for (const first of [{ folder: "/tmp" }, { proxy: { address: "203.0.113.1:80", user: "a", password: "hunter2" }, folder: "/tmp" }, "nonsense hunter2"]) {
    const other = start(proxy, { first });
    assert.equal(await other.ended, 2);
    assert.doesNotMatch(other.errors(), /hunter2/);
  }
});
