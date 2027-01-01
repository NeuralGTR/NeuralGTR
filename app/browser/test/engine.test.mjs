// The built engine as the app uses it: what it shows, what it answers, and what it refuses. `node --test test/`, after
// `node scripts/build.mjs`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, test as plain } from "node:test";

import { engines, listen, makeAuthority, noMore, noRoom, program, start, startProxy, startSecure, startSigned, startTrap, startUnknown, stopAll, until, wait, written } from "./engine.mjs";
import { makePdf } from "./pdf.mjs";
import { lockedIn, lookedUp, memoryOf, ports, processes, shown, watching, withPages } from "./system.mjs";

/** One that hangs is over after two minutes, and the others go on. */
const test = (name, how, run) => plain(name, { timeout: 120_000, ...(run ? how : {}) }, run ?? how);
/** Without a screen, Chromium on Linux says no by itself to all that a page asks for but the microphone, and asks nobody. */
const silent = process.platform === "linux";

const { h264 } = JSON.parse(readFileSync(new URL("../chromium.json", import.meta.url), "utf8")).archives[`${process.platform}-${process.arch}`];
/** With what account each request came that could have had one. */
const accounts = [];
/** Three seconds of green with a tone: H.264 and AAC. It says which colors it has, or a player guesses those of old television. */
const FILM = readFileSync(new URL("green.mp4", import.meta.url));
/** That, the same cut into parts as sites that hand a video over piece by piece have it, and hiss in HE-AAC, whose upper half is kept apart. */
const FILMS = { "/green.mp4": FILM, "/green-in-parts.mp4": readFileSync(new URL("green-in-parts.mp4", import.meta.url)), "/hiss.m4a": readFileSync(new URL("hiss.m4a", import.meta.url)) };
/** Plays `v` at the press of a button into nothing, so that nobody hears it, and says how high and how loud it is, and how much of it is above 12 kHz. */
const LISTENS = `<script>
  onclick = async () => {
    const c = new AudioContext({ sinkId: { type: "none" } }), a = c.createAnalyser();
    a.fftSize = 8192, a.smoothingTimeConstant = 0;
    c.createMediaElementSource(v).connect(a);
    window.heard = () => {
      const wave = new Float32Array(a.fftSize), parts = new Float32Array(a.frequencyBinCount);
      a.getFloatTimeDomainData(wave), a.getFloatFrequencyData(parts);
      const power = parts.map((p) => 10 ** (p / 10)), high = Math.round(12000 / c.sampleRate * a.fftSize), all = (p) => p.reduce((x, y) => x + y, 0);
      return { pitch: wave.filter((w, i) => i && wave[i - 1] < 0 && w >= 0).length / wave.length * c.sampleRate, loud: Math.sqrt(all(wave.map((w) => w * w)) / wave.length), high: all(power.slice(high)) / all(power) };
    };
    await v.play().catch(() => 0);
  };</script>`;
const PAGES = {
  "/film": `<body style="margin:0"><video id=v src=/green.mp4 loop style="display:block;width:200px;height:200px"></video>${LISTENS}`,
  "/film-in-parts": `<body style="margin:0"><video id=v loop style="display:block;width:200px;height:200px"></video>${LISTENS}<script>
    const all = new MediaSource(); v.src = URL.createObjectURL(all);
    all.onsourceopen = async () => { const b = all.addSourceBuffer('video/mp4; codecs="avc1.64000a, mp4a.40.2"'); b.onupdateend = () => all.readyState === "open" && all.endOfStream(); b.appendBuffer(await (await fetch("/green-in-parts.mp4")).arrayBuffer()); };</script>`,
  "/hiss": `<body style="margin:0"><video id=v src=/hiss.m4a loop style="display:block;width:200px;height:200px"></video>${LISTENS}`,
  "/red": "<body style='margin:0;background:rgb(255,0,0)'>",
  "/type": "<body style='margin:0'><input id=t style='width:200px;height:40px'><a href=/red style='position:absolute;left:0;top:100px;width:100px;height:50px;display:block'>go</a>",
  "/menu": "<body style='margin:0;background:rgb(0,0,255)'><select style='width:100px;height:30px'><option>1<option>2<option>3<option>4<option>5<option>6</select>",
  // Words further down, in a box that scrolls by itself, and below it.
  "/words": `<title>Words</title><body style='margin:0'><p style='margin-top:2000px'>a needle</p><div id=box style='height:200px;overflow:auto'><p style='margin-top:900px'>needle</p><p style='margin-top:900px'>end</p></div>
    <p style='margin:2000px 0'>last needle</p>`,
  "/keys": `<title>Keys</title><body style='margin:0;height:3000px'><textarea id=t style='width:200px;height:60px'></textarea><p>one two one</p><script>
    const all = []; for (const n of ["keydown", "keypress", "keyup"]) addEventListener(n, (e) => all.push([n, e.key, e.code, e.keyCode, e.shiftKey, e.metaKey, e.repeat].join(" ")));
    for (const n of ["mousedown", "dblclick", "contextmenu", "wheel"]) addEventListener(n, (e) => all.push([n, e.button, e.clientX, e.clientY].join(" ")));</script>`,
  // As many in a second on a slow computer, where it gets its turn less often.
  "/busy": `<script>let n = 0; setInterval(() => { while (n < performance.now() * 2) (document.title = ++n), console.log(n); }, 5)</script>`,
  ...Object.fromEntries(
    Object.entries({
      titles: `document.title = ++n + "y".repeat(5000)`,
      "short-titles": `document.title = ++n % 10`,
      lines: `console.log(++n)`,
      icons: `icon.href = "data:," + ++n + "y".repeat(5000)`,
    }).map(([name, what]) => [
      `/flood/${name}`,
      `<link rel=icon id=icon><script>let n = 0; const f = () => { for (const end = performance.now() + 40; performance.now() < end; ) ${what}; setTimeout(f, 0); }; setTimeout(f, 100)</script>`,
    ]),
  ),
  "/flood/frames": `<body><script>setInterval(() => { for (let i = 0; i < 20; i++) { const f = document.createElement("iframe"); f.src = "/empty"; document.body.append(f); setTimeout(() => f.remove(), 200); } }, 10)</script>`,
  // 300 in a second, on a slow computer too.
  "/some-frames": `<body><script>let n = 0; setInterval(() => { for (; n < performance.now() * 0.3; n++) { const f = document.createElement("iframe"); f.src = "/empty"; document.body.append(f); setTimeout(() => f.remove(), 200); } }, 10)</script>`,
  // Always on its way to a page that never answers.
  "/leaving": `<script>let n = 0; setInterval(() => { location.href = "/never?" + n; for (let i = 0; i < 300; i++) document.title = n++ + "y".repeat(300); }, 1)</script>`,
  "/new-frames": `<title>new</title><body><script>setInterval(() => document.body.replaceChildren(...Array.from({ length: 40 }, () => { const f = document.createElement("iframe"); f.src = "/empty"; return f; })), 2000)</script>`,
  "/many-frames": `<title>many</title><body>${"<iframe src=/red></iframe>".repeat(100)}`,
  "/talk": `<body><script>console.warn("careful"); console.error("bad"); alert("stuck?"); onbeforeunload = (e) => e.preventDefault();</script>`,
  "/frames": `<body><iframe src="file:///etc/passwd"></iframe><iframe src="/red"></iframe>`,
  "/around": `<iframe allow="microphone; clipboard-read" src="http://other.localhost/inside"></iframe>`,
  "/inside": `<script>navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => 0)</script>`,
  "/hands-on": `<body style='margin:0'><iframe style='border:0;width:400px;height:300px' allow="microphone *; clipboard-read *" src="http://other.localhost/reads"></iframe>`,
  "/reads": `<body style='margin:0;height:100vh'>in<script>onclick = () => navigator.clipboard.readText().then(() => "given", (e) => e.name).then((w) => parent.postMessage(w, "*"))</script>`,
  "/tone": `<body style="margin:0;height:300px;font-size:60px">Press here<script>addEventListener("mousedown", () => { const c = new AudioContext(), o = c.createOscillator(); o.frequency.value = 440; o.connect(c.destination); o.start(); window.c = c; })</script>`,
  "/to-and-fro": `<script>navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => { location = (location.hostname === "site.localhost" ? "http://other.localhost" : "http://site.localhost") + "/to-and-fro"; })</script>`,
  "/own": `<body style='margin:0'>press<iframe style='border:0;width:400px;height:300px;margin-top:100px' allow="geolocation *" src="http://other.localhost/own-inside"></iframe>`,
  "/own-inside": `<body><script>
    const heard = []; addEventListener("message", () => parent.postMessage(heard.join(" "), "*"));
    navigator.geolocation.getCurrentPosition(() => heard.push("place"), (e) => heard.push("no" + e.code));
    Notification.requestPermission().then((w) => heard.push(w, Notification.permission));</script>`,
  "/form": `<body style='margin:0'><form id=f method=post action=/red><input name=name autocomplete=name style='width:200px'><input name=email type=email><input name=street autocomplete=street-address><input name=card autocomplete=cc-number><input name=p type=password></form>`,
  "/pdf-inside": `<body style="margin:0"><iframe src="/shown.pdf" style="border:0;width:100vw;height:100vh"></iframe>`,
  // Chromium's own buttons for asking, which count a press by themselves.
  "/buttons": `<body>${["geolocation", "microphone", "camera"].map((n, i) => `<${n} id=${n} style='position:absolute;left:0;top:${i * 100}px'></${n}>`).join("")}<script>
    const heard = []; for (const b of document.querySelectorAll("[id]")) for (const what of ["promptaction", "location", "stream"])
      b.addEventListener(what, () => heard.push(b.id + (b.position || b.stream ? " given" : " no")));</script>`,
  "/ahead": `<script type=speculationrules>{ "prerender": [{ "source": "list", "urls": ["/loaded-ahead"] }] }</script><body style='margin:0;height:100vh'>press`,
  "/loaded-ahead": `<iframe src="http://other.localhost/inside-ahead"></iframe><script>fetch("/early?" + document.prerendering)</script>`,
  "/ask": `<body style='margin:0;height:100vh' onclick='todo()'>press<input type=file id=f hidden><script>function todo(){}</script>`,
};
const site = (url, s, q) => {
  if (url.pathname === "/paper.pdf") return s.writeHead(200, { "content-type": "application/pdf", "content-disposition": "attachment" }).end("%PDF-1.4");
  if (url.pathname === "/shown.pdf") return s.writeHead(200, { "content-type": "application/pdf" }).end(makePdf({ link: "http://site.localhost/red", script: `app.alert("hi"); app.launchURL("http://site.localhost/by-itself"); this.submitForm("http://127.0.0.1:${trap.port}/form");` }));
  if (url.pathname === "/file.zip") return s.writeHead(200, { "content-type": "application/zip", "content-disposition": "attachment" }).end("PK");
  if (url.pathname === "/endless") {
    s.writeHead(200, { "content-type": "application/zip", "content-disposition": 'attachment; filename="../../passwd.zip"' });
    const more = setInterval(() => s.writableNeedDrain || s.write(Buffer.alloc(1e6)), 20);
    return s.on("close", () => clearInterval(more));
  }
  if (url.pathname === "/cut") {
    s.writeHead(200, { "content-type": "application/zip", "content-disposition": "attachment", "content-length": 50 }).write("PK");
    return setTimeout(() => s.destroy(), 500);
  }
  if (url.pathname === "/never") return;
  if (url.pathname === "/language") return s.writeHead(200, { "content-type": "text/html" }).end(`<title>${q.headers["accept-language"]}</title>`);
  if (url.pathname === "/got") return s.writeHead(200, { "content-type": "text/html" }).end(`<title>${q.headers.cookie ?? "none"}</title>`);
  if (url.pathname === "/sign-in") return s.writeHead(200, { "content-type": "text/html", "set-cookie": ["new=n3w-5312; Max-Age=9000; HttpOnly; SameSite=Lax", "stay=changed; Max-Age=9000", "tab=until-closed"] }).end();
  const film = FILMS[url.pathname];
  if (film) return s.writeHead(200, { "content-type": "video/mp4", "content-length": film.length }).end(film);
  if (url.pathname === "/private" && q.headers.authorization === `Basic ${btoa("ada:engine-1843")}`) return s.writeHead(200, { "content-type": "text/html" }).end("<title>in</title>");
  if (url.pathname === "/system-account") {
    accounts.push(q.headers.authorization);
    return s.writeHead(401, { "www-authenticate": ["Negotiate", "NTLM"] }).end("no");
  }
  if (url.pathname === "/private") return s.writeHead(401, { "www-authenticate": 'Basic realm="x"' }).end("no");
  // With this, Chromium from 159 on loads frames of other sites ahead too.
  const ahead = url.pathname === "/loaded-ahead" ? { "supports-loading-mode": "prerender-cross-origin-frames" } : {};
  s.writeHead(200, { "content-type": "text/html", ...ahead }).end(PAGES[url.pathname] ?? "");
};
const at = (path) => `http://site.test${path}`;

let proxy, trap, e, loads;
before(async () => {
  [proxy, trap] = [await startProxy(site), await startTrap()];
  loads = mkdtempSync(path.join(os.tmpdir(), "ngtr-loads-"));
  e = start(proxy, { downloads: loads, args: ["--remote-debugging-port=0", "--no-proxy-server", "--no-sandbox"] });
  await e.heard("ready");
});
// Chromium keeps the pictures of about ten pages, and a menu that finds no room among them isn't drawn.
afterEach(async (t) => {
  // An engine of a test's own goes with it, also when it failed, so that the next one isn't slowed.
  for (const one of engines) {
    if (!t.passed) console.log(one.story());
    if (one === e) continue;
    engines.delete(one);
    await one.stop().catch(() => undefined);
  }
  const gone = new Set(e.said.filter((s) => s.said === "closed").map((s) => s.page));
  for (const { page } of e.said.filter((s) => s.said === "opened" && !gone.has(s.page))) e.tell({ close: { page } });
});
after(async () => {
  await stopAll();
  rmSync(loads, { recursive: true, force: true });
});

test("macOS can say why the microphone is wanted, in each of the app's languages", { skip: process.platform !== "darwin" }, () => {
  // Without these words macOS ends the engine, with all its pages, as soon as one listens.
  const contents = path.join(program, "../..");
  const read = (file) => JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path.join(contents, file)], { encoding: "utf8" })).NSMicrophoneUsageDescription;
  const messages = new URL("../../../web/src/messages/", import.meta.url);
  const words = (locale) => JSON.parse(readFileSync(new URL(`${locale}/desktop.json`, messages), "utf8")).permissions.microphone;
  assert.equal(read("Info.plist"), words("en"));
  const all = readdirSync(messages, { withFileTypes: true }).filter((d) => d.isDirectory());
  assert.ok(all.length > 1);
  for (const { name } of all) assert.equal(read(`Resources/${name}.lproj/InfoPlist.strings`), words(name), name);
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

test("a person's keys and mouse are what a page gets from a keyboard and a mouse", async () => {
  const page = await e.open(at("/keys"));
  e.tell({ focus: { page, on: true } });
  const mouse = (what, more) => e.tell({ mouse: { page, what, x: 50, y: 20, button: "left", clicks: 1, ...more } });
  const key = (code, text = "", mods = {}, more = {}) => [true, false].forEach((down) => e.tell({ key: { page, code, down, text: down ? text : "", mods, ...more } }));
  for (const clicks of [1, 2]) (mouse("down", { clicks }), mouse("up", { clicks }));
  key("KeyA", "A", { shift: true });
  key("Digit7", "日");
  key("Enter", "\r");
  key("KeyB", "b");
  key("ArrowLeft");
  key("Backspace");
  // A shortcut writes nothing, and a place that no keyboard has is nothing.
  key("KeyS", "s", { meta: true });
  key("Nonsense", "x");
  await until("what was typed", async () => (await e.js(page, "t.value")) === "A日b");
  mouse("down", { button: "right" });
  mouse("up", { button: "right" });
  e.tell({ wheel: { page, x: 50, y: 200, across: 0, down: -120, smooth: true } });
  await until("the page further down", () => e.js(page, "scrollY > 0"));
  const all = await e.js(page, "all");
  for (const want of ["keydown A KeyA 65 true false false", "keypress A KeyA 65 true false false", "keyup A KeyA 65 true false false", "keydown ArrowLeft ArrowLeft 37 false false false", "dblclick 0 50 20", "mousedown 2 50 20"])
    assert.ok(all.includes(want), `${want} in ${all.join("; ")}`);
  assert.ok(all.some((l) => l.startsWith("keydown s KeyS 83 false true")) && !all.some((l) => l.startsWith("keypress s")));
  e.tell({ edit: { page, what: "select-all" } });
  await until("all of it chosen", async () => (await e.js(page, "t.selectionEnd - t.selectionStart")) === 3);
  // Meant for a site that the page isn't on any more.
  e.tell({ edit: { page, what: "cut", site: "http://other.test" } });
  assert.equal(await e.js(page, "t.value"), "A日b");
});

test("a Mac's shortcuts for text are the page's first", { skip: process.platform !== "darwin" }, async () => {
  const page = await e.open(at("/keys"));
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 20);
  const press = (code, text, does, mods) => [true, false].forEach((down) => e.tell({ key: { page, code, down, text, mods: { meta: true, ...mods }, ...(does ? { does } : {}) } }));
  const has = (what, want, ask = "t.value") => until(what, async () => (await e.js(page, ask)) === want);
  for (const letter of ["a", "b"]) for (const down of [true, false]) e.tell({ key: { page, code: `Key${letter.toUpperCase()}`, down, text: down ? letter : "" } });
  await has("what was typed", "ab");
  press("KeyA", "a", "select-all");
  await has("all of it chosen", 2, "t.selectionEnd - t.selectionStart");
  press("KeyZ", "z", "undo");
  await has("nothing", "");
  press("KeyZ", "z", "redo", { shift: true });
  await has("it back", "ab");
  const all = await e.js(page, "all");
  assert.ok(all.some((l) => l.startsWith("keydown z KeyZ 90 true true")), all.join("; "));
  // By words and to the ends of a line.
  await e.js(page, "(t.value = 'one two', t.setSelectionRange(7, 7))");
  const move = async (code, mods, want) => {
    for (const down of [true, false]) e.tell({ key: { page, code, down, mods } });
    await has(`${code} ${JSON.stringify(mods)}`, want, "[t.value, t.selectionStart, t.selectionEnd].join()");
  };
  await move("ArrowLeft", { alt: true }, "one two,4,4");
  await move("ArrowLeft", { meta: true }, "one two,0,0");
  await move("ArrowRight", { meta: true, shift: true }, "one two,0,7");
  await move("ArrowDown", { meta: true }, "one two,7,7");
  await move("ArrowLeft", { alt: true }, "one two,4,4");
  await move("Backspace", { meta: true }, "two,0,0");
  // The clipboard isn't tried here: it is that of whoever runs this.
  await e.js(page, "addEventListener('keydown', (e) => e.metaKey && e.preventDefault())");
  press("KeyZ", "z", "undo");
  await e.js(page, "new Promise((done) => setTimeout(done, 200))");
  assert.equal(await e.js(page, "t.value"), "two");
});

test("a page that says things without end doesn't fill the engine or stop the other pages", { timeout: 240_000 }, async (t) => {
  // One of its own, or what is left of the flood would slow the tests after it.
  const e = start(proxy);
  await e.heard("ready");
  const opens = Date.now();
  const other = await e.open(at("/red"));
  // How long a page with nothing in it takes to open here, when nobody holds the engine up.
  const pace = Date.now() - opens;
  const of = (page, what) => e.said.filter((s) => s.page === page && s.said === what);
  const memory = () => memoryOf(e.child.pid);
  const busy = await e.open(at("/busy"));
  await wait(2000);
  // Its lines and its title are said in short, and it goes on.
  assert.ok(of(busy, "title").length < 100, `${of(busy, "title").length} titles`);
  await until("the words for what is left out", () => of(busy, "console").some((s) => /left out/.test(s.text)));
  assert.equal(await e.run(busy, "1"), 1);
  // Many frames at once are no reason to stop a page.
  // A hundred of them beside the busy one take a slow computer longer than ten seconds.
  const many = await e.open(at("/many-frames"), undefined, 10_000 + 40 * pace);
  await e.heard("loaded", many);
  t.diagnostic(`${pace} ms for an empty page`);
  // What the same number of titles and of lines costs the engine here: with short titles Windows on x64 needs far longer than all others.
  const costs = [];
  let room = 0;
  for (const [name, what] of [["titles", "document.title = i % 10"], ["lines", "console.log(i)"]]) {
    const began = Date.now();
    await e.js(many, `(() => { for (let i = 0; i < 1500; i++) ${what}; })()`);
    assert.equal(await e.run(other, "1"), 1);
    costs.push(`${Date.now() - began} ms for 1500 ${name}`);
    room = Math.max(room, Date.now() - began);
  }
  // And what an answer takes before anything floods.
  const calm = [];
  for (let i = 0; i < 20; i++) {
    const began = Date.now();
    assert.equal(await e.run(other, "1"), 1);
    calm.push(Date.now() - began);
    await wait(100);
  }
  calm.sort((a, b) => a - b);
  t.diagnostic(`${costs.join(", ")}, ${calm[10]} ms for an answer and ${calm[19]} ms for one before the first flood`);
  // One that says more than Chromium can take is stopped before that fills the memory, and can be loaded again. An engine
  // may keep up with one: then it may go on, as long as the memory doesn't go on growing and the other pages answer. Linux doesn't
  // give back what was needed at the start. One answer may be late, as a page that starts is work too.
  const flood = await e.open();
  const floods = Object.keys(PAGES).filter((p) => p.startsWith("/flood/"));
  let stopped = 0;
  for (const what of floods) {
    const before = memory();
    const ended = () => of(flood, "crashed").length > stopped;
    const grown = [];
    const took = [];
    const [from, began] = [e.said.length, Date.now()];
    // In ms after the flood began.
    const when = (is) => {
      const i = e.said.findIndex((s, i) => i >= from && s.page === flood && is(s));
      return i < 0 ? "never" : `at ${e.began + e.times[i] - began} ms`;
    };
    const story = () => `told to stop ${when((s) => s.said === "console" && /never stopped saying things/.test(s.text))} and ended ${when((s) => s.said === "crashed")}`;
    // An engine that waits for good is something else than a slow one, so it is asked once more. The ten seconds are for a computer that
    // takes 150 ms for those titles or lines, and one that takes longer has as much longer, up to half a minute.
    const late = async (no) => {
      const more = await e.run(other, "1").then(() => "answers again", () => "still has no answer");
      if (more === "answers again" && Date.now() - began < Math.min(3, room / 150) * 10_000) return 1;
      throw new Error(`${what}: ${no.message}, ${story()}. After ${Date.now() - began} ms the other page ${more}`);
    };
    e.tell({ go: { page: flood, url: at(what) } });
    for (const end = Date.now() + 10_000; !ended() && Date.now() < end; await wait(250)) {
      const asked = Date.now();
      assert.equal(await e.run(other, "1").catch(late), 1, what);
      took.push(Date.now() - asked);
      grown.push(memory() - before);
    }
    took.sort((a, b) => a - b);
    const [usual, slowest] = [took[took.length >> 1], took.at(-1)];
    const half = grown.length >> 1;
    const [first, most] = [Math.max(...grown.slice(0, half)), Math.max(...grown)];
    const how = `${Math.round(first)} MB more and then ${Math.round(most)} MB, ${usual} ms for an answer and ${slowest} ms for one`;
    t.diagnostic(`${what}: ${ended() ? "stopped" : "goes on"}, with ${how}, ${story()}`);
    if (!ended() && most < 500 && most - first < 50 && usual < 500 && slowest < 5000) continue;
    await until(`the end of ${what}, with ${how}`, ended);
    stopped++;
    assert.equal(await e.run(other, "1"), 1, what);
  }
  // A Mac doesn't keep up with one that makes frames. Linux in CI does with each of them, and eight at once are below.
  if (process.platform === "darwin") assert.ok(stopped > 0);
  assert.ok(of(flood, "console").filter((s) => /never stopped saying things/.test(s.text)).length >= stopped);
  // Pages that are too much only together are stopped until the rest is no longer too much. On a slow computer an honest one that makes
  // frames now and then can go with them (src/crowd.rs), as little is heard of each while they are held. It has to come back then.
  const honest = await e.open(at("/new-frames"));
  const some = [];
  for (let i = 0; i < 8; i++) some.push(await e.open());
  const looks = await watching(e.child.pid);
  for (const page of some) e.tell({ go: { page, url: at("/some-frames") } });
  // When the engine said so of a page, in ms after it was started.
  const when = (page, is) => e.times[e.said.findIndex((s) => s.page === page && is(s))];
  const told = (page) => when(page, (s) => s.said === "console" && /never stopped saying things/.test(s.text));
  const crashed = (page) => when(page, (s) => s.said === "crashed");
  // While it is behind it holds the pages' processes, so that what waits doesn't go on growing (src/hold.rs).
  const gone = async () => {
    await looks.paused();
    return some.filter(crashed).length > 4;
  };
  const how = () => [...some.map((page) => `page ${page}: told at ${told(page)} ms, ended at ${crashed(page)} ms`), ...looks.story.slice(-60)].join("\n  ");
  await until("the end of most of them", gone, 30_000).catch((no) => Promise.reject(new Error(`${no.message}\n  ${how()}`)));
  // Those that are stopped within a second of their start needn't be: the engine may still count the flood before them.
  const quick = some.filter((page) => told(page) - when(page, (s) => s.said === "at" && s.url === at("/some-frames")) < 1000).length > 4;
  assert.ok(looks.ever.size || quick, `none was held\n  ${how()}`);
  // Chromium first goes through what it had taken in from them (docs/operations/security.md).
  await until("an answer of another page", () => e.run(other, "1").then((n) => n === 1, () => false), 45_000);
  // Not the busy one's: it says thousands of things a second itself, and may be stopped with the others.
  assert.deepEqual([other, many].flatMap((page) => of(page, "crashed")), []);
  await until("all to go on", async () => !(await looks.paused()).length);
  // It can still be stopped while the engine goes through the last of what the others said.
  let wrong = 0;
  await until("the honest page", () => {
    if (of(honest, "crashed").length > wrong) {
      wrong++;
      e.tell({ go: { page: honest, url: at("/new-frames") } });
    }
    // Nobody answers a question to a page that ends just then, so it is asked again.
    return Promise.race([e.js(honest, "document.title").then((title) => title === "new", () => false), wait(3000)]);
  }, 30_000);
  t.diagnostic(`the honest page ${wrong ? "was stopped too" : "stayed"}`);
  assert.ok(wrong < 2, "it came back and was stopped again");
  // `ps` also counts what Chromium gave back and macOS hasn't taken yet, some of it from each flood.
  assert.ok(memory() < 2500, `${memory()} MB`);
  e.tell({ go: { page: flood, url: at("/red") } });
  await until("the page again", () => of(flood, "loaded").some((s) => s.url === at("/red")));
});

test("a page that is told to stop ends although it is on its way to another one", async (t) => {
  // Chromium itself refuses to end such a page's process when it is asked for it as developer tools ask.
  const e = start(proxy);
  await e.heard("ready");
  const pages = [];
  for (let i = 0; i < 8; i++) pages.push(await e.open());
  for (const page of pages) e.tell({ go: { page, url: at("/leaving") } });
  const first = (page, is) => e.said.findIndex((s) => s.page === page && is(s));
  const told = () => pages.filter((page) => first(page, (s) => s.said === "console" && /never stopped saying things/.test(s.text)) >= 0);
  const ended = (page) => first(page, (s) => s.said === "crashed") >= 0;
  // An engine that keeps up with them all tells none.
  await until("the first to be told", () => told().length, 20_000).catch((no) => {
    if (process.platform === "darwin") throw no;
    t.diagnostic("none was told to stop");
  });
  await until("the end of all that were told", () => told().every(ended), 45_000).catch((no) => Promise.reject(new Error(`${no.message}: ${told().filter(ended).length} of ${told().length}`)));
});

test("inside another app, as in ours, it starts too", { skip: process.platform !== "darwin" }, async () => {
  const folder = mkdtempSync(path.join(realpathSync(os.tmpdir()), "ngtr-inside-"));
  try {
    const resources = path.join(folder, "Another.app/Contents/Resources");
    mkdirSync(resources, { recursive: true });
    const [own, below] = [program.slice(0, program.indexOf("/Contents/")), program.slice(program.indexOf("/Contents/"))];
    execFileSync("cp", ["-cR", own, resources]);
    const one = start(proxy, { at: path.join(resources, path.basename(own)) + below });
    await until("the engine", () => one.said.some((s) => s.said === "ready"), 30_000);
    const page = await one.open();
    one.tell({ go: { page, url: at("/red") } });
    await until("the page's color", () => one.color(page, 5, 5) === "255,0,0");
    await one.stop();
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a page that is held when the engine crashes doesn't stay", async () => {
  const one = start(proxy);
  await one.heard("ready");
  const pages = [];
  for (let i = 0; i < 8; i++) pages.push(await one.open());
  const looks = await watching(one.child.pid);
  for (const page of pages) one.tell({ go: { page, url: at("/some-frames") } });
  const held = await until("one that is held", async () => (await looks.paused())[0], 30_000).catch((no) => Promise.reject(new Error([no.message, ...looks.story.slice(-60)].join("\n  "))));
  // The engine alone, as in a crash. Its app ends the rest of its group then, except on Windows, where the system has to do it.
  one.child.kill("SIGKILL");
  await one.ended;
  try {
    if (process.platform !== "win32") one.kill();
  } catch (e) {
    // macOS has ended all of it by itself.
    assert.equal(e.code, "ESRCH");
  }
  const there = () => {
    try {
      return process.kill(held, 0);
    } catch (e) {
      return e.code === "EPERM";
    }
  };
  await until("the end of the held one", () => !there());
});

test("the engine says which Chromium runs, and not which one it was made for", async () => {
  const page = await e.open(at("/words"));
  const its = await e.js(page, "navigator.userAgent.match(/Chrome\\/(\\d+)/)[1]");
  assert.match(e.said.find((s) => s.said === "ready").chromium, new RegExp(`^${its}\\.\\d+\\.\\d+\\.\\d+$`));
});

test("looking for words shows each place in turn, in a box that scrolls too, at any size, and gives the page no person's press", async () => {
  const page = await e.open(at("/words"));
  await e.heard("loaded", page);
  const seen = `(() => { const all = [...document.querySelectorAll("p")].filter((p) => /needle/.test(p.textContent)); const b = box.getBoundingClientRect();
    return all.flatMap((p, i) => { const r = p.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && (i !== 1 || (r.top >= b.top && r.bottom <= b.bottom)) ? [i + 1] : [] }) })()`;
  for (const zoom of [1, 1.5]) {
    e.tell({ zoom: { page, to: zoom } });
    await until("its size", async () => (await e.js(page, "devicePixelRatio")) === zoom);
    for (const [back, want] of [[false, 1], [false, 2], [false, 3], [false, 1], [true, 3]]) {
      e.tell({ find: { page, text: "needle", back } });
      await until(`place ${want} at ${zoom}`, async () => e.said.findLast((s) => s.page === page && s.said === "found")?.at === want && (await e.run(page, seen)).includes(want));
    }
    e.tell({ "find-stop": { page } });
    await e.js(page, "(box.scrollTo(0, 0), scrollTo(0, 0), getSelection().removeAllRanges(), 1)");
  }
  assert.equal(await e.js(page, "navigator.userActivation.hasBeenActive"), false);
});

test("where a page is, what it is called and what it says come back, and it goes back, on and larger", async () => {
  const page = await e.open(at("/keys"));
  const last = (what) => e.said.findLast((s) => s.page === page && s.said === what);
  await until("its title", () => last("title")?.title === "Keys");
  assert.deepEqual([last("arrived").url, last("loaded").status], [at("/keys"), 200]);
  e.tell({ go: { page, url: at("/red") } });
  await until("the second page", () => last("loaded").url === at("/red") && last("at").back);
  e.tell({ move: { page, to: "back" } });
  await until("the first again", () => last("arrived").url === at("/keys") && last("at").forward && !last("at").loading);
  e.tell({ find: { page, text: "one", back: false } });
  await until("both places, and the first is chosen", () => last("found")?.matches === 2 && last("found").at === 1);
  e.tell({ "find-stop": { page } });
  e.tell({ zoom: { page, to: 2 } });
  await until("half as many points", async () => (await e.js(page, "innerWidth")) === 200);
  e.tell({ zoom: { page, to: 1 } });
  // One that shows a box of its own, and asks to stay when it is left.
  e.tell({ go: { page, url: at("/talk") } });
  await until("its words", () => ["warning careful", "error bad"].every((w) => e.said.some((s) => s.page === page && s.said === "console" && `${s.level} ${s.text}` === w)));
  await until("it loaded", () => last("loaded").url === at("/talk"));
  e.tell({ go: { page, url: at("/red") } });
  await until("the next page", () => last("loaded").url === at("/red"));
});

test("an address that pages may not go to is refused, however they get there", async () => {
  const page = await e.open(at("/red"));
  const refused = (what, url) => until(`the refusal of ${url}`, () => e.said.some((s) => s.page === page && s.said === "refused" && s.what === what && s.url.startsWith(url)));
  for (const url of ["file:///etc/passwd", "chrome://version/", "javascript:alert(1)", "http://me:pw@site.test/"]) {
    e.tell({ go: { page, url } });
    await refused("address", url);
  }
  await e.js(page, "location = 'data:text/html,x', 1").catch(() => undefined);
  await e.js(page, "location = 'mailto:a@site.test', 1").catch(() => undefined);
  await refused("address", "mailto:");
  assert.equal(await e.js(page, "location.href"), at("/red"));
  await e.open(at("/frames"));
  await wait(300);
  assert.ok(!e.said.some((s) => ["arrived", "loaded"].includes(s.said) && /^(file|chrome|data|mailto):/.test(s.url)));
});

test("the developer tools do what is on the list, on the site it was meant for", async () => {
  const page = await e.open(at("/red"));
  const no = (method, params) => assert.rejects(e.tools(page, method, params), /The browser doesn't do that/, method);
  await no("Runtime.evaluate", { expression: "1" });
  await no("Network.enable");
  // Nor for a website that the app says the agent uses.
  e.tell({ inspect: { page, on: true } });
  await no("Network.enable");
  await no("Page.navigate", { url: at("/type") });
  await no("Storage.getCookies");
  // What one world of scripts keeps, the page's own never sees, and it is there for the next.
  await e.run(page, "globalThis.kept = 5");
  assert.deepEqual([await e.run(page, "kept"), await e.js(page, "typeof kept")], [5, "undefined"]);
  // The page's own world has a number too, and the engine takes it from nobody.
  for (let contextId = 1; contextId <= 12; contextId++) {
    const r = await e.tools(page, "Runtime.evaluate", { contextId, expression: "typeof kept" }).catch((x) => x);
    if (!(r instanceof Error)) assert.equal(r.result.value, "number", `world ${contextId} is the one that was made`);
  }
  const [mine, other] = [900_001, 900_002];
  for (const [id, site] of [[mine, "http://site.test"], [other, "http://site.test:81"]]) e.tell({ tools: { page, site, message: { id, method: "Page.getFrameTree" } } });
  const answer = (id) => until("an answer", () => e.events.find((m) => m.id === id));
  assert.ok((await answer(mine)).result);
  assert.match((await answer(other)).error.message, /another site/);
});

test("a local page stays on this computer, and shows what it asks for and does", async () => {
  const mine = start(proxy, { pages: "local", downloads: loads });
  await mine.heard("ready");
  const page = await mine.open("http://site.localhost/red");
  // Not even where it was told of a folder.
  await mine.js(page, "location = '/file.zip', 1");
  await until("the refusal of a download", () => mine.said.some((s) => s.said === "refused" && s.what === "download"));
  assert.deepEqual(readdirSync(loads), []);
  for (const url of [at("/red"), "http://192.168.1.1/"]) {
    mine.tell({ go: { page, url } });
    await until(`the refusal of ${url}`, () => mine.said.some((s) => s.said === "refused" && s.what === "address" && s.url === url));
  }
  await mine.js(page, `location = ${JSON.stringify(at("/red"))}, 1`);
  await until("the refusal of its own try", () => mine.said.filter((s) => s.said === "refused" && s.url === at("/red")).length === 2);
  // Only the project's files, and only where they are, count as safe without https.
  for (const [engine, name, safe] of [[mine, "p-1.project.invalid", true], [e, "p-1.project.invalid", false], [e, "xproject.invalid", false]]) {
    assert.equal(await engine.js(await engine.open(`http://${name}/red`), "isSecureContext"), safe, `${name} ${safe}`);
  }
  // Nothing of it before the agent uses the page.
  for (const what of ["Network.enable", "Profiler.start", "HeapProfiler.takeHeapSnapshot", "Accessibility.getFullAXTree"]) await assert.rejects(mine.tools(page, what), /doesn't do that/, what);
  const other = await mine.open("http://site.localhost/red");
  mine.tell({ inspect: { page, on: true } });
  await assert.rejects(mine.tools(other, "Network.enable"), /doesn't do that/);
  await mine.tools(page, "Network.enable");
  await mine.js(page, "fetch('/type').then((r) => r.text())");
  const got = await until("the request", () => mine.events.find((m) => m.method === "Network.responseReceived" && m.params.response.url.endsWith("/type")));
  await until("all of it", () => mine.events.some((m) => m.method === "Network.loadingFinished" && m.params.requestId === got.params.requestId));
  assert.match((await mine.tools(page, "Network.getResponseBody", { requestId: got.params.requestId })).body, /input id=t/);
  assert.ok((await mine.tools(page, "Runtime.getHeapUsage")).usedSize > 0);
  // The headers with their cookies are news that the engine keeps to itself.
  const news = new Set(mine.events.filter((m) => m.method).map((m) => m.method));
  assert.deepEqual([...news].filter((n) => !/^Network\.(requestWillBeSent|responseReceived|loadingFinished|loadingFailed)$/.test(n)), []);
  // And nothing more once the agent is done with it.
  mine.tell({ inspect: { page, on: false } });
  const so = mine.events.length;
  await mine.js(page, "fetch('/type').then((r) => r.text())");
  assert.deepEqual(mine.events.slice(so), []);
  await assert.rejects(mine.tools(page, "Network.getResponseBody", { requestId: got.params.requestId }), /doesn't do that/);
  // By this the app finds what is left after a crash (../../crates/ngtr-engine/src/folder.rs, whose tests do that).
  const known = `${mine.folder}.in-use`;
  writeFileSync(known, "");
  mine.tell("quit");
  await mine.ended;
  // Its folder goes with it, also when the app that made it is gone. On Windows Chromium still has some of it open then, and the app
  // removes that after the engine, as `ended` did here, or at its next start.
  if (process.platform !== "win32") assert.deepEqual([mine.left(), existsSync(known)], [[], false]);
  assert.ok(!existsSync(mine.folder));
  rmSync(known, { force: true });
});

test("an open menu of a page is in its picture until it closes", async () => {
  const page = await e.open(at("/menu"));
  await until("the page", () => e.color(page, 50, 100) === "0,0,255");
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 15);
  await until("the menu", () => e.color(page, 50, 100) !== "0,0,255");
  for (const down of [true, false]) e.tell({ key: { page, code: "Escape", down } });
  await until("the page without it", () => e.color(page, 50, 100) === "0,0,255");
});

test("menus open however many pages there are, while those that nobody sees are hidden", async () => {
  for (let n = 1; n <= 12; n++) {
    const page = await e.open(at("/menu"));
    await until("the page", () => e.color(page, 50, 100) === "0,0,255");
    if (n === 12) {
      e.tell({ focus: { page, on: true } });
      await e.press(page, 50, 15);
      await until("the menu", () => e.color(page, 50, 100) !== "0,0,255");
    } else e.tell({ hide: { page, on: true } });
  }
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

test("files, cameras and Chromium's own ways to places and notifications are refused", async () => {
  const page = await e.open("http://site.localhost/ask");
  const refused = (what) => until(`the refusal of ${what}`, () => e.said.some((s) => s.page === page && s.said === "refused" && s.what === what));
  await e.js(page, "todo = () => f.click(), 1");
  await e.press(page, 50, 50);
  await refused("files");
  for (const what of ["getUserMedia({ video: true })", "getUserMedia({ audio: true, video: true })", "getDisplayMedia()"]) {
    assert.notEqual(await e.js(page, `navigator.mediaDevices.${what}.then(() => 'given', (e) => e.name)`), "given", what);
  }
  await refused("devices");
  // The page's own functions ask the app (the test below). Chromium's own ways to the same are closed: those of a page inside it that
  // shares its site, and a worker's.
  await e.js(page, "inside = document.body.appendChild(document.createElement('iframe')).contentWindow, 1");
  assert.equal(await e.js(page, "new Promise((r) => inside.navigator.geolocation.getCurrentPosition(() => r('given'), (e) => r(e.code)))"), 1);
  assert.notEqual(await e.js(page, "inside.Notification.requestPermission()"), "granted");
  assert.notEqual(await e.js(page, "new Promise((r) => new Worker(URL.createObjectURL(new Blob(['postMessage(Notification.permission)']))).onmessage = (m) => r(m.data))"), "granted");
  if (!silent) await refused("permission");
  assert.ok(!e.said.some((s) => s.page === page && s.said === "asks"), "the user is asked for none of it");
});

test("what Chromium would do with its maker's servers isn't there for a page, in a frame or a worker either", async () => {
  const page = await e.open("http://site.localhost/ask");
  const gone = ["SpeechRecognition", "webkitSpeechRecognition", "Translator", "LanguageDetector", "PublicKeyCredential"];
  const there = `${JSON.stringify(gone)}.filter((n) => n in self).join()`;
  assert.equal(await e.js(page, there), "");
  assert.equal(await e.js(page, `inside = document.body.appendChild(document.createElement("iframe")).contentWindow, inside.eval(${JSON.stringify(there)})`), "");
  const worker = `new Promise((r) => new Worker(URL.createObjectURL(new Blob([${JSON.stringify(`postMessage(${there})`)}]))).onmessage = (m) => r(m.data))`;
  assert.equal(await e.js(page, worker), "");
  // Models that run on this computer: none is there, and no page gets one fetched, which would be gigabytes.
  await e.press(page, 50, 50);
  for (const name of ["LanguageModel", "Summarizer", "Writer", "Rewriter", "Proofreader"]) {
    const has = await e.js(page, `typeof ${name} === "undefined" ? "unavailable" : ${name}.availability().catch((e) => e.name)`);
    assert.equal(has, "unavailable", name);
  }
});

test("Chromium's own buttons for the place, the microphone and the camera give nothing", async () => {
  const page = await e.open("http://site.localhost/buttons");
  const refused = () => e.said.filter((s) => s.page === page && s.said === "refused" && s.what === "permission").length;
  for (const name of ["geolocation", "microphone", "camera"]) {
    // Chromium takes no press on one that has just come.
    await wait(1000);
    const [x, y, wide] = await e.js(page, `(({ x, y, width, height }) => [x + width / 2, y + height / 2, width])(${name}.getBoundingClientRect())`);
    assert.ok(wide > 0, `${name} is a button`);
    const before = refused();
    await e.press(page, x, y);
    if (silent) await wait(1000);
    else await until(`the refusal of ${name}`, () => refused() > before);
  }
  await wait(300);
  assert.ok(!(await e.js(page, "heard.join()")).includes("given"));
  assert.ok(!e.said.some((s) => s.page === page && s.said === "asks"), "the user is asked for none of it");
});

test("a page that another one wants loaded ahead is fetched through the proxy, and nothing of it runs before somebody goes there", async () => {
  const before = proxy.asked.length;
  const asked = (what) => proxy.asked.slice(before).filter((u) => u.includes(what)).length;
  const page = await e.open("http://site.localhost/ahead");
  await until("the page ahead", () => asked("/loaded-ahead"));
  await e.press(page, 50, 50);
  await wait(1500);
  // Chromium throws such a page away here. Should a new one keep it, what it may do then has to be looked at.
  assert.equal(asked("/early?"), 0);
  assert.equal(asked("/inside-ahead"), 0);
  await e.js(page, "location.href = '/loaded-ahead', 1");
  await until("the page itself", () => asked("/early?false") && asked("/inside-ahead"));
  assert.equal(asked("/early?true"), 0);
});

test("a certificate that isn't valid opens nothing, and there is no way past it", async () => {
  const unknown = await startUnknown(proxy, "unknown.test");
  try {
    const page = await e.open("http://site.localhost/ask");
    e.tell({ focus: { page, on: true } });
    const refused = () => e.said.filter((s) => s.page === page && s.said === "refused" && s.what === "certificate");
    // What a page asks for from there.
    assert.equal(await e.js(page, "fetch('https://unknown.test/data', { mode: 'no-cors' }).then(() => 'given', () => 'no')"), "no");
    e.tell({ go: { page, url: "https://unknown.test/page" } });
    const failed = await until("the failure", () => e.said.find((s) => s.page === page && s.said === "unreachable"));
    assert.ok(failed.code <= -200 && failed.code > -300, `a certificate's: ${failed.code}`);
    await until("both refusals", () => refused().some((s) => s.url === "https://unknown.test/page"));
    // The words that open such a page in Chrome, and once more.
    for (const letter of "thisisunsafe") for (const down of [true, false]) e.tell({ key: { page, code: `Key${letter.toUpperCase()}`, down, text: down ? letter : "" } });
    await wait(500);
    e.tell({ move: { page, to: "reload" } });
    await wait(1500);
    assert.deepEqual(unknown.got, [], "nothing was asked for over such a connection");
  } finally {
    unknown.stop();
  }
});

test("an authority of the user's own counts when the app names it at the start, within its own limits, and never when it is distrusted", async () => {
  const own = makeAuthority();
  const all = {
    own,
    unnamed: makeAuthority(),
    distrusted: makeAuthority(),
    limited: makeAuthority({ limits: ["nameConstraints=critical,permitted;DNS:limited.test"] }),
    // For programs, not for websites.
    programs: makeAuthority({ limits: ["extendedKeyUsage=codeSigning"] }),
    none: makeAuthority({ ca: "CA:FALSE" }),
    below: makeAuthority({ by: own }),
    "distrusted below": makeAuthority({ by: own }),
    short: makeAuthority({ ca: "CA:TRUE,pathlen:0" }),
  };
  const deep = makeAuthority({ by: all.short });
  const alone = makeAuthority({ ca: "CA:FALSE", usage: "digitalSignature", limits: ["subjectAltName=DNS:alone.test", "extendedKeyUsage=serverAuth"] });
  const texts = (...names) => names.map((n) => all[n].text);
  const certificates = { trusted: texts("own", "distrusted", "limited", "programs", "none", "short").concat(alone.text), distrusted: texts("distrusted", "distrusted below") };
  const cases = [
    // The first is asked for at once, before anything else could have told the engine.
    ["distrusted.test", "distrusted", false],
    ["localhost", "own", true],
    ["unnamed.test", "unnamed", false],
    ["limited.test", "limited", true],
    ["www.limited.test", "limited", true],
    ["elsewhere.test", "limited", false],
    ["programs.test", "programs", false],
    ["none.test", "none", false],
    ["below.test", "below", true, [all.below]],
    ["distrusted-below.test", "distrusted below", false, [all["distrusted below"]]],
    ["short.test", "short", true],
  ];
  const sites = [];
  const told = start(proxy, { certificates });
  try {
    for (const [name, by, , between] of cases) sites.push(await startSigned(proxy, all[by], name, between));
    sites.push(await startSigned(proxy, deep, "deep.test", [deep]));
    // A website's own certificate isn't an authority, also when the system takes it.
    sites.push(await startSecure(proxy, "alone.test", readFileSync(alone.key), readFileSync(alone.cert)));
    await told.heard("ready");
    // The proxy here asks for its password only on the way to a site like this one.
    await told.open(at("/red"));
    const tried = async ([name, , opens], i) => {
      const page = await told.open();
      told.tell({ go: { page, url: `https://${name}/page` } });
      const its = (what) => told.said.find((s) => s.page === page && s.said === what && s.url === `https://${name}/page`);
      const end = await until(`an end for ${name}`, () => its("unreachable") ?? (its("loaded")?.status ? its("loaded") : null));
      assert.equal(end.said === "loaded", opens, `${name}: ${JSON.stringify(end)}`);
      if (!opens) assert.ok(end.code <= -200 && end.code > -300, `${name}: ${end.code}`);
      assert.equal(sites[i].got.length > 0, opens, name);
    };
    const [first, ...others] = [...cases, ["deep.test", "", false], ["alone.test", "", false]];
    await tried(first, 0);
    // Together, as Chromium waits three seconds before it says no.
    await Promise.all(others.map((c, i) => tried(c, i + 1)));
    // Another engine, which wasn't told, doesn't know it.
    const page = await e.open(at("/red"));
    e.tell({ go: { page, url: "https://localhost/page" } });
    await until("the refusal", () => e.said.some((s) => s.page === page && s.said === "refused" && s.what === "certificate"));
  } finally {
    told.tell("quit");
    await told.ended;
    for (const s of sites) s.stop();
    for (const a of [...Object.values(all), deep, alone]) a.gone();
  }
});

test("nobody adds an authority later: not a page, not the agent's tools, and not an order", async () => {
  const own = makeAuthority();
  const theirs = await startSigned(proxy, own, "later.test");
  try {
    const page = await e.open(at("/red"));
    e.tell({ certificates: { trusted: [own.text], distrusted: [] } });
    e.tell({ go: { page, url: "https://later.test/a", certificates: { trusted: [own.text], distrusted: [] } } });
    for (const [method, params] of [["Security.setIgnoreCertificateErrors", { ignore: true }], ["Security.setOverrideCertificateErrors", { override: true }]]) await assert.rejects(e.tools(page, method, params), undefined, method);
    // Offered as a file, nothing takes it in.
    const offers = await e.open(at("/red"));
    await e.js(offers, `document.body.append(Object.assign(document.createElement("iframe"), { src: "data:application/x-x509-ca-cert;base64,${own.text}" }))`);
    for (const url of ["chrome://certificate-manager/", "chrome://settings/certificates"]) {
      const its = await e.open();
      e.tell({ go: { page: its, url } });
      await until(`the refusal of ${url}`, () => e.said.some((s) => s.page === its && s.said === "refused"));
    }
    e.tell({ go: { page, url: "https://later.test/b" } });
    await until("the refusal", () => e.said.some((s) => s.page === page && s.said === "refused" && s.what === "certificate"));
    assert.deepEqual(theirs.got, []);
  } finally {
    theirs.stop();
    own.gone();
  }
});

test("a website's own question for a password waits for the user, and is asked for that site only", async () => {
  const page = await e.open("http://site.localhost/ask");
  const said = (what) => e.said.filter((s) => s.page === page && s.said === what);
  const refused = () => said("refused").filter((s) => s.what === "password").length;
  let count = 0;
  const ask = () => (count++, until("the question", () => said("sign-in")[count - 1]));
  const give = (n, given, of = page) => e.tell({ "sign-in": { page: of, n, given } });
  const right = { name: "ada", password: "engine-1843" };

  // Not for what a page takes in from another site.
  await e.js(page, "new Image().src = 'http://other.localhost/private', document.body.append(Object.assign(document.createElement('iframe'), { src: 'http://other.localhost/private' })), 1");
  await until("the refusal", () => refused() > 0);
  await wait(500);
  assert.equal(said("sign-in").length, 0);

  e.tell({ go: { page, url: "http://site.localhost/private" } });
  const first = await ask();
  assert.equal(first.from, "http://site.localhost");
  give(first.n, right, page + 1000);
  give(first.n + 1000, right);
  await wait(300);
  assert.ok(!said("loaded").some((s) => s.url.endsWith("/private")), "it waits");
  give(first.n, null);
  await until("the page without", () => said("loaded").some((s) => s.url.endsWith("/private") && s.status === 401));
  // After a no, the page can't ask again until somebody does something.
  const before = refused();
  await e.js(page, "location.reload(), 1");
  await until("the refusal", () => refused() > before);
  give(first.n, right);
  assert.equal(said("sign-in").length, count);

  // A wrong one is asked about again, and the right one opens the page and is known to the site from then on.
  e.tell({ move: { page, to: "reload" } });
  give((await ask()).n, { ...right, password: "wrong" });
  give((await ask()).n, right);
  await until("the page", () => said("title").some((s) => s.title === "in"));
  assert.equal(await e.js(page, "fetch('/private').then((r) => r.status)"), 200);
  assert.equal(said("sign-in").length, count);
  // Another site isn't told.
  e.tell({ go: { page, url: "http://other.localhost/private" } });
  assert.equal((await ask()).from, "http://other.localhost");
  // It is over with the page, and then the next can ask.
  e.tell({ go: { page, url: "http://site.localhost/ask" } });
  await until("the page after it", () => said("loaded").at(-1).url.endsWith("/ask"));
  e.tell({ go: { page, url: "http://other.localhost/private" } });
  give((await ask()).n, null);
  await until("the end", () => said("loaded").at(-1).url.endsWith("/private"));
  assert.ok(!JSON.stringify(e.said).includes("engine-1843"));
});

const PLACE = `new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no)).then((p) => JSON.stringify(p), (e) => "no" + e.code + (e instanceof GeolocationPositionError))`;
const NOTICES = "Notification.requestPermission()";
const DONE = "new Notification('Done', { body: '3 files', tag: 'a' })";

test("a website gets the place and shows notifications only after the user's yes, and only its own page", async () => {
  const page = await e.open("http://site.localhost/ask");
  const said = (what, of = page) => e.said.filter((s) => s.page === of && s.said === what);
  let count = 0;
  const ask = async (what) => {
    await e.press(page, 50, 50);
    await e.js(page, `got = "waits", ${what}.then((v) => got = v, (e) => got = e.name), 1`);
    count++;
    return until(`the question about ${what}`, () => said("asks")[count - 1]);
  };
  const got = (what) => until(what, async () => (await e.js(page, "got")) === what);
  const answer = (n, yes, more = {}) => e.tell({ allow: { page, n, yes, ...more } });
  const place = { latitude: 52.5, longitude: 13.4 };

  // A no, with a place that somebody sent along by mistake.
  let one = await ask(PLACE);
  assert.deepEqual([one.what, one.from], [["location"], "http://site.localhost"]);
  assert.equal(await e.js(page, "got"), "waits");
  answer(one.n + 1000, true, { place });
  answer(one.n, false, { place });
  await got("no1true");
  // Nobody pressed anything since: it isn't asked about again.
  await e.js(page, `got = "waits", ${PLACE}.then((v) => got = v), 1`);
  await got("no1true");
  assert.equal(said("asks").length, count);
  // A yes, for two at once; and one that the system couldn't find.
  one = await ask(`Promise.all([${PLACE}, ${PLACE}]).then((all) => all.map((p) => JSON.parse(p).coords).map((c) => [c.latitude, c.longitude, c.accuracy].join(" ")).join(", "))`);
  answer(one.n, true, { place });
  await got("52.5 13.4 1000, 52.5 13.4 1000");
  assert.equal(await e.js(page, "navigator.permissions.query({ name: 'geolocation' }).then((p) => p.state)"), "granted");
  one = await ask(PLACE);
  answer(one.n, true);
  await got("no2true");
  // Looking all the time asks once, and ends.
  await e.press(page, 50, 50);
  await e.js(page, "got = '', id = navigator.geolocation.watchPosition((p) => got += p.coords.latitude + ';'), 1");
  one = await until("the question of a watch", () => said("asks")[count]);
  count++;
  answer(one.n, true, { place });
  await got("52.5;");
  await e.js(page, "navigator.geolocation.clearWatch(id), 1");

  // Notifications: none before the yes, whatever the page does.
  assert.equal(await e.js(page, "Notification.permission"), "default");
  await e.js(page, `got = "", n = ${DONE}, n.onerror = () => got = "none", 1`);
  await got("none");
  one = await ask(NOTICES);
  assert.deepEqual(one.what, ["notifications"]);
  assert.equal(said("notice").length, 0);
  answer(one.n, true, { place, text: "copied" });
  await got("granted");
  await e.js(page, `got = "", n = ${DONE}, n.onshow = () => got += "shown ", n.onclick = () => got += "clicked", 1`);
  const notice = await until("the notification", () => said("notice")[0]);
  assert.deepEqual([notice.title, notice.body, notice.silent, notice.from], ["Done", "3 files", false, "http://site.localhost"]);
  e.tell({ noticed: { page: page + 1000, n: notice.n, clicked: true } });
  e.tell({ noticed: { page, n: notice.n, clicked: true } });
  e.tell({ noticed: { page, n: notice.n, clicked: true } });
  await got("shown clicked");
  // Not as many as it likes.
  await e.js(page, `got = 0, Array.from({ length: 30 }, () => ${DONE}.onerror = () => got++), 1`);
  await until("the end of them", async () => (await e.js(page, "got")) === 21);
  assert.equal(said("notice").length, 10);

  // The next page is told what the app knows, and only if it is that site's.
  e.tell({ go: { page, url: "http://other.localhost/ask" } });
  await until("another site", () => said("loaded").at(-1).url === "http://other.localhost/ask");
  e.tell({ notifies: { page, site: "http://site.localhost" } });
  await wait(300);
  assert.equal(await e.js(page, "Notification.permission"), "default");
  e.tell({ notifies: { page, site: "http://other.localhost" } });
  await until("what the app knows", async () => (await e.js(page, "Notification.permission")) === "granted");

  // One inside a page asks for nothing, whatever the page hands it, and neither does a page that others can change on its way.
  const outer = await e.open("http://site.localhost/own");
  await e.press(outer, 100, 200);
  await e.js(outer, "got = '', onmessage = (m) => got = m.data, 1");
  await until("the refusals inside", async () => (await e.js(outer, "frames[0].postMessage(1, '*'), got")) === "no1 denied denied");
  assert.equal(said("asks", outer).length, 0);
  const plain = await e.open("http://site.test/ask");
  await e.press(plain, 50, 50);
  assert.equal(await e.js(plain, PLACE), "no1true");
  assert.equal(await e.js(plain, NOTICES), "default");
  assert.equal(said("asks", plain).length, 0);
});

test("the user's own pages get neither the place nor notifications", async () => {
  const own = start(proxy, { pages: "local" });
  const page = await own.open("http://site.localhost/ask");
  await own.press(page, 50, 50);
  assert.equal(await own.js(page, PLACE), "no1true");
  assert.equal(await own.js(page, NOTICES), "default");
  own.tell({ notifies: { page, site: "http://site.localhost" } });
  assert.ok(!own.said.some((s) => s.said === "asks" || s.said === "notice"));
});

const MICROPHONE = "navigator.mediaDevices.getUserMedia({ audio: true })";
const CLIPBOARD = "navigator.clipboard.readText()";
/** Has a page ask for something. `got` is then "waits", "given" or the name of the refusal: never what was on the clipboard. */
const wants = (engine, page, what) => engine.js(page, `got = "waits", ${what}.then(() => got = "given", (e) => got = e.name), 1`);

test("a website waits for the user's answer about the microphone and the clipboard, and no is no", async () => {
  // There is no yes here: on a Mac the system would then ask whoever runs this.
  const page = await e.open("http://site.localhost/ask");
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 50);
  const asked = () => e.said.filter((s) => s.page === page && s.said === "asks");
  const refused = () => e.said.filter((s) => s.page === page && s.said === "refused").length;
  const got = () => e.js(page, "got");
  let count = 0;
  const ask = async (what) => {
    await e.press(page, 50, 50);
    await wants(e, page, what);
    count++;
    return until(`the question about ${what}`, () => asked()[count - 1]);
  };
  const kinds = [[MICROPHONE, "microphone", CLIPBOARD], [CLIPBOARD, "clipboard", MICROPHONE]];
  for (const [what, word, other] of kinds) {
    const one = await ask(what);
    assert.deepEqual([one.what, one.from], [[word], "http://site.localhost"]);
    // One question at a time, and an answer that is for something else is none.
    const before = refused();
    await e.js(page, `${other}.catch(() => 0), 1`);
    await until("the refusal of a second", () => refused() > before);
    e.tell({ allow: { page: page + 1000, n: one.n, yes: false } });
    e.tell({ allow: { page, n: one.n + 1000, yes: false } });
    await wait(300);
    assert.equal(await got(), "waits");
    e.tell({ allow: { page, n: one.n, yes: false } });
    await until("the refusal", async () => (await got()) === "NotAllowedError");
    // A page that is left asks for nothing any more, and the next one is asked about anew.
    await ask(what === CLIPBOARD ? MICROPHONE : what);
    await e.js(page, "location.reload(), 1");
    await until("the page again", () => e.js(page, "typeof got").then((t) => t === "undefined", () => false));
    await e.press(page, 50, 50);
  }
  const last = await ask(CLIPBOARD);
  e.tell({ allow: { page, n: last.n, yes: false } });
  await until("the last refusal", async () => (await got()) === "NotAllowedError");
  // After a no, the page can't ask again until somebody does something.
  await wants(e, page, MICROPHONE);
  await until("its refusal", async () => (await got()) === "NotAllowedError");
  assert.equal(asked().length, count);
  await ask(MICROPHONE);
});

test("two websites that lead to each other ask once, until somebody does something", async () => {
  const page = await e.open("http://site.localhost/ask");
  const asked = () => e.said.filter((s) => s.page === page && s.said === "asks");
  e.tell({ go: { page, url: "http://site.localhost/to-and-fro" } });
  e.tell({ allow: { page, n: (await until("the question", () => asked()[0])).n, yes: false } });
  await until("them to go on", () => e.said.filter((s) => s.page === page && s.said === "loaded" && s.url.includes("/to-and-fro")).length > 6);
  assert.equal(asked().length, 1);
});

test("a website learns no names of microphones, cameras and loudspeakers without a yes", async () => {
  const page = await e.open("http://site.localhost/ask");
  const names = `const seen = [], note = (v) => (seen.push(JSON.stringify(v) ?? String(v)), v);
    // What a page can change to look at what passes through it.
    for (const [on, name] of [[Promise.prototype, "then"], [Array.prototype, "map"], [Function.prototype, "call"], [Function.prototype, "apply"]]) { const was = on[name]; on[name] = function (...a) { return note(Reflect.apply(was, this, a)); }; }
    Object.defineProperty(Promise.prototype, "constructor", { get() { return class extends Promise { constructor(f) { super(f); note(this); } }; } });`;
  const list = (on) => `${on}.navigator.mediaDevices.enumerateDevices().then((all) => all.map((d) => [d instanceof ${on}.MediaDeviceInfo, d.kind, d.label, d.deviceId, d.groupId, JSON.stringify(d)].join("|")))`;
  const none = ["audioinput", "audiooutput"].map((kind) => `true|${kind}||||${JSON.stringify({ deviceId: "", kind, label: "", groupId: "" })}`);
  // Never what it got: a failure would print the names of whoever runs this.
  const nameless = async (of, on, what) => assert.ok(JSON.stringify(await e.js(of, on)) === JSON.stringify(none), `${what} got names`);
  await nameless(page, list("window"), "the page");
  // A frame has functions of its own from its first moment, before any address is there.
  for (const make of ["{}", "{ srcdoc: '<p>' }", "{ src: '/ask' }"]) await nameless(page, `(f = Object.assign(document.createElement("iframe"), ${make}), document.body.append(f), ${list("f.contentWindow")})`, make);
  const passed = await e.js(page, `(() => { ${names} return Promise.race([navigator.mediaDevices.enumerateDevices(), new Promise((d) => setTimeout(d, 500))]).then(() => seen.join()); })()`);
  assert.ok(!/"(label|deviceId)":"[^"]/.test(passed), "names passed through what the page changed");
  // A page that calls the function that asks, and gets a no, knows no more.
  await e.js(page, `${MICROPHONE}.catch(() => 0), 1`);
  const { n } = await until("the question", () => e.said.find((s) => s.page === page && s.said === "asks"));
  e.tell({ allow: { page, n, yes: false } });
  await wait(300);
  const other = await e.open("http://site.localhost/ask");
  await nameless(other, list("window"), "another page");
});

test("what is inside a website's page, and the user's own pages, ask for nothing", async () => {
  const page = await e.open("http://site.localhost/around");
  await until("the refusals", () => e.said.filter((s) => s.page === page && s.said === "refused").length >= 1);
  await wait(500);
  assert.ok(!e.said.some((s) => s.page === page && s.said === "asks"));
  // One that the page hands its right to would ask in the page's name.
  const around = await e.open("http://site.localhost/hands-on");
  e.tell({ focus: { page: around, on: true } });
  await e.js(around, "got = 'nothing', addEventListener('message', (m) => got = m.data), 1");
  await until("the frame's refusal", async () => (await e.press(around, 100, 100), await wait(200), (await e.js(around, "got")) === "NotAllowedError"));
  assert.ok(!e.said.some((s) => s.page === around && s.said === "asks"));
  const mine = start(proxy, { pages: "local" });
  await mine.heard("ready");
  const own = await mine.open("http://site.localhost/ask");
  await mine.js(own, "fetch('/private').then((r) => r.status)");
  await until("the refusal of a password", () => mine.said.some((s) => s.said === "refused" && s.what === "password"));
  await wants(mine, own, MICROPHONE);
  await until("the refusal", async () => (await mine.js(own, "got")) === "NotAllowedError");
  assert.ok(!mine.said.some((s) => s.said === "asks" || s.said === "sign-in"));
  mine.tell("quit");
  await mine.ended;
});

test("a password for a site with a certificate is never asked for without one", async () => {
  const mute = net.createServer();
  const stop = await listen(mute);
  proxy.ways["site.localhost:443"] = mute.address().port;
  // The page is on its way to the real site, which never answers, and the picture is from the same name and port in the clear.
  const page = await e.open("http://site.localhost:443/ask");
  const said = (what) => e.said.filter((s) => s.page === page && s.said === what);
  await e.js(page, `(setTimeout(() => { location = "https://site.localhost/slow"; setTimeout(() => { new Image().src = "http://site.localhost:443/private"; }, 300); }, 50), 1)`);
  const question = await until("the question", () => said("sign-in")[0]);
  assert.equal(question.from, "http://site.localhost:443");
  delete proxy.ways["site.localhost:443"];
  await stop();
});

// A program that is in a sandbox already can't get another, so the system refuses the engine its lock.
test("where Linux doesn't let Chromium lock its pages in there is no engine", { skip: process.platform !== "linux" || noRoom() }, async () => {
  // In a room of its own the test may set what the whole system has.
  const its = start(proxy, { inside: noMore("max_user_namespaces") });
  assert.equal(await its.ended, 2);
  assert.match(its.errors(), /doesn't let Chromium lock its pages in/);
  assert.deepEqual(its.said, []);
});

test("without the system's lock there is no engine", { skip: process.platform !== "darwin" }, async () => {
  const its = start(proxy, { inside: ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)"] });
  assert.notEqual(await its.ended, 0);
  assert.match(its.errors(), /The system doesn't lock the engine in/);
  assert.deepEqual(its.said, []);
});

test("where Linux gives out no network of its own there is no engine", { skip: process.platform !== "linux" || noRoom() }, async () => {
  // Chromium could still lock its pages in.
  const its = start(proxy, { inside: noMore("max_net_namespaces") });
  assert.equal(await its.ended, 2, its.errors());
  assert.match(its.errors(), /The system doesn't lock the engine in/);
  assert.deepEqual(its.said, []);
});

test("on Linux each engine is in a network of its own, keeps nothing of a crash and never outlives the one outside", { skip: process.platform !== "linux" }, async () => {
  for (const pages of ["web", "local", "own"]) {
    const one = start(proxy, { pages });
    await one.heard("ready");
    const inner = processes(one.child.pid).find((p) => p.parent === one.child.pid && p.command.includes("--apart"));
    assert.ok(inner, pages);
    const of = (pid, what) => readFileSync(`/proc/${pid}/${what}`, "utf8");
    const ways = (pid) => of(pid, "net/dev").split("\n").slice(2).filter(Boolean).map((l) => l.split(":")[0].trim());
    assert.deepEqual(ways(inner.pid), ["lo"], pages);
    assert.ok(ways(one.child.pid).length > 1, "the test needs a network outside");
    for (const pid of [one.child.pid, inner.pid]) assert.match(of(pid, "limits"), /^Max core file size +1 +1 /m);
    one.child.kill("SIGKILL");
    await until("the end of the one inside", () => {
      try { return /^State:\s*Z/m.test(of(inner.pid, "status")); } catch { return true; }
    });
  }
});

test("it starts on a Linux that allows no crash files at all", { skip: process.platform !== "linux" }, async () => {
  const one = start(proxy, { inside: ["prlimit", "--core=0:0"] });
  await one.heard("ready");
  await one.stop();
});

// A Mac would then ask whoever runs this, so it isn't tried there.
test("a yes is for the page that asked, until it is left", { skip: process.platform === "darwin" }, async () => {
  const page = await e.open("http://site.localhost/ask");
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 50);
  const asked = () => e.said.filter((s) => s.page === page && s.said === "asks");
  await wants(e, page, MICROPHONE);
  const left = await until("a question", () => asked()[0]);
  await e.js(page, "location.reload(), 1");
  await until("the page again", () => e.js(page, "typeof got").then((t) => t === "undefined", () => false));
  await e.press(page, 50, 50);
  await wants(e, page, MICROPHONE);
  const now = await until("another", () => asked()[1]);
  e.tell({ allow: { page, n: left.n, yes: true } });
  await wait(300);
  assert.equal(await e.js(page, "got"), "waits", "a yes for the page before");
  e.tell({ allow: { page, n: now.n, yes: true } });
  await until("it", async () => (await e.js(page, "got")) === "given");
  await e.js(page, "location.reload(), 1");
  await until("the page again", () => e.js(page, "typeof got").then((t) => t === "undefined", () => false));
  await e.press(page, 50, 50);
  await wants(e, page, MICROPHONE);
  await until("a new question", () => asked()[2]);
});

test("a PDF is shown, alone and in a page, is searched and saved, and does nothing by itself", async () => {
  const before = proxy.asked.length;
  const red = "255,0,0";
  for (const address of ["/shown.pdf", "/pdf-inside"]) {
    const page = await e.open(`http://site.localhost${address}`);
    const said = (what) => e.said.filter((s) => s.page === page && s.said === what);
    await until("its picture", () => e.color(page, 200, 200) === red);
    // Its script ran, as the box that it wanted to show says.
    await until("its script", () => said("refused").some((s) => s.what === "dialog"));
    e.tell({ find: { page, text: "needle", back: false } });
    await until("its word", () => said("found").at(-1)?.matches === 1);
    e.tell({ "find-stop": { page } });
    if (address === "/shown.pdf") {
      // The viewer's own button.
      await e.press(page, 296, 28);
      const { n, name } = await until("the download", () => said("download")[0]);
      assert.equal(name, "shown.pdf");
      e.tell({ drop: { page, n } });
    }
    await e.press(page, 200, 200);
    await until("where its link leads", () => said("arrived").at(-1).url === "http://site.localhost/red");
  }
  assert.ok(!proxy.asked.slice(before).some((a) => a.includes("by-itself")), String(proxy.asked.slice(before)));
  assert.deepEqual(trap.reached, []);
  // The viewer itself is nobody's to open.
  const viewer = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html";
  const page = await e.open("http://site.localhost/red");
  const refused = () => e.said.filter((s) => s.page === page && s.said === "refused").map((s) => [s.what, s.url]);
  await e.js(page, `(() => { const f = document.createElement("iframe"); f.src = "${viewer}?http://site.localhost/shown.pdf"; document.body.append(f); return 1; })()`);
  await until("the frame's refusal", () => refused().some(([what, url]) => what === "frame" && url === "chrome-extension://invalid/"));
  e.tell({ go: { page, url: viewer } });
  await until("the address's refusal", () => refused().some(([what, url]) => what === "address" && url === viewer));
});

test("a website's download is held until the app says yes, and is then a file only in the folder for them", async () => {
  const page = await e.open("http://site.localhost/ask");
  const said = (what) => e.said.filter((s) => s.page === page && s.said === what);
  let count = 0;
  /** Presses for a download, and waits until the app hears of it. */
  const ask = async (address) => {
    await e.js(page, `todo = () => location = ${JSON.stringify(address)}, 1`);
    await e.press(page, 50, 50);
    count++;
    return until(`the download of ${address}`, () => said("download")[count - 1]);
  };
  // Chromium has Windows check a file before it says that it is there. In CI that wasn't over after ten seconds once.
  const over = (n) => until(`the end of ${n}`, () => said("downloaded").find((s) => s.n === n), process.platform === "win32" ? 60_000 : undefined);
  const files = () => readdirSync(loads);

  // It never ends. Without an answer it stops, whatever its server has.
  const endless = await ask("/endless");
  assert.deepEqual([endless.url, endless.name], ["http://site.localhost/endless", "_.._passwd.zip"]);
  // Chromium begins it under a name of its own, and gives it the engine's at once.
  const held = await until("a file", () => files().find((name) => name.endsWith(".part")));
  const size = () => statSync(path.join(loads, held)).size;
  await until("a rest", async () => {
    const was = size();
    await wait(1000);
    return size() === was;
  });
  // The page starts another, by itself and for a press: there is one question at a time.
  await e.js(page, "location = '/file.zip', 1");
  await until("the refusal of a second", () => said("refused").some((s) => s.what === "download"));
  e.tell({ drop: { page: page + 1000, n: endless.n } });
  await wait(300);
  assert.deepEqual(files(), [held], "another page's number ends nothing");
  e.tell({ drop: { page, n: endless.n } });
  await until("nothing left", () => files().length === 0);

  // A PDF is one too when its server says so.
  const paper = await ask("/paper.pdf");
  assert.equal(paper.name, "paper.pdf");
  e.tell({ drop: { page, n: paper.n } });
  await until("nothing left again", () => files().length === 0);

  // After a no it takes a press to ask again.
  const before = said("refused").length;
  for (let i = 0; i < 2; i++) {
    const first = i === 0 ? await ask("/file.zip") : undefined;
    if (first) e.tell({ drop: { page, n: first.n } });
    await e.js(page, "location = '/file.zip', 1");
    await until("the refusal of one without a press", () => said("refused").length > before + i);
  }
  assert.equal(said("download").length, count);

  // Where it may go: that folder, and no name that is taken.
  writeFileSync(path.join(loads, "taken"), "mine");
  for (const to of [path.join(loads, "taken"), path.join(loads, "..", "ngtr-elsewhere"), path.join(e.folder, "x"), path.join(loads, "sub", "x"), loads, "x"]) {
    const { n } = await ask("/file.zip");
    e.tell({ save: { page, n, to } });
    assert.equal((await over(n)).worked, false, to);
    await until("nothing but what was there", () => files().join() === "taken");
  }
  assert.equal(readFileSync(path.join(loads, "taken"), "utf8"), "mine");

  const { n } = await ask("/file.zip");
  e.tell({ save: { page, n, to: path.join(loads, "good") } });
  assert.equal((await over(n)).worked, true);
  assert.equal(readFileSync(path.join(loads, "good"), "utf8"), "PK");

  // One that is cut off is no file, and one that runs ends with its page.
  const cut = await ask("/cut");
  e.tell({ save: { page, n: cut.n, to: path.join(loads, "cut") } });
  assert.equal((await over(cut.n)).worked, false);
  const runs = await ask("/endless");
  e.tell({ save: { page, n: runs.n, to: path.join(loads, "runs") } });
  await until("more of it", () => said("downloading").some((s) => s.n === runs.n && s.got > 3e6));
  e.tell({ close: { page } });
  await until("only what was wanted", () => files().sort().join() === "good,taken");

});

// Chromium tells of a download before it knows where its file is, and can't be stopped by the app until then.
test("a page that closes as its download begins leaves no file", async () => {
  const before = readdirSync(loads);
  let came = 0;
  // Every other one closes once the app has heard of its download, as a slow computer may not begin one in a few milliseconds.
  for (let i = 0; i < 30; i++) {
    const page = await e.open("http://site.localhost/ask");
    await e.js(page, `todo = () => Object.assign(document.createElement("a"), { download: "x", href: "data:application/zip;base64,${"A".repeat(400_000)}" }).click(), 1`);
    e.press(page, 50, 50).catch(() => undefined);
    await (i % 2 ? e.heard("download", page) : wait(3 + (i % 10) / 2));
    e.tell({ close: { page } });
    await e.heard("closed", page);
    came += e.said.filter((s) => s.page === page && s.said === "download").length;
  }
  assert.ok(came >= 15, `${came} of them began`);
  const left = () => readdirSync(loads).filter((f) => !before.includes(f));
  await until("no file of theirs", () => !left().length).catch((no) => {
    throw new Error(`${no.message}, but ${left().map((f) => `${f} with ${statSync(path.join(loads, f), { throwIfNoEntry: false })?.size} bytes`)}`);
  });
});

test("Chromium asks nobody about the pages, their forms and their downloads either", async () => {
  const page = await e.open("http://site.localhost/form");
  await e.press(page, 50, 10);
  e.tell({ write: { page, text: "Ada" } });
  await e.js(page, "f.requestSubmit(), 1");
  await wait(3000);
  // All that the tests before this one did is in it: Google heard of each form's fields and each download.
  // No address outside a test ends in .test.
  const known = /^(http:\/\/)?([a-z.-]+\.test|(site|other)\.localhost|p-1\.project\.invalid|xproject\.invalid|192\.168\.1\.1|127\.0\.0\.1|localhost|\[::1\])[:/]/;
  assert.deepEqual(proxy.asked.filter((u) => !known.test(u)), []);
});

test("on Linux the app gets what a page plays, until the page is muted or gone", { skip: process.platform !== "linux" }, async () => {
  const page = await e.open(at("/tone"));
  const loud = () => e.sounds.filter((s) => s.page === page && s.samples.some((v) => Math.abs(v) > 0.1));
  e.tell({ focus: { page, on: true } });
  await e.press(page, 50, 20);
  await until("the tone's clock", () => e.js(page, "window.c?.currentTime > 1"));
  assert.equal(loud().length, 0, "a muted page is heard");
  e.tell({ mute: { page, on: false } });
  await until("a second of it", () => loud().length >= 40);
  const got = loud().slice(5, 40);
  assert.ok(got.every((s) => s.rate === 48000 && s.sides === 2 && s.samples.length >= 200 && s.samples.length <= 9600), JSON.stringify(got.map((s) => [s.rate, s.sides, s.samples.length])));
  // 440 a second, on both sides.
  const left = got.flatMap((s) => s.samples.filter((_, i) => i % 2 === 0));
  const ups = left.filter((v, i) => i && left[i - 1] < 0 && v >= 0).length / (left.length / 48000);
  assert.ok(ups > 400 && ups < 480, `${ups} a second`);
  e.tell({ mute: { page, on: true } });
  await until("its end", () => e.sounds.findLast((s) => s.page === page).samples.length === 0);
  const then = loud().length;
  await wait(1000);
  assert.equal(loud().length, then, "it goes on");
  e.tell({ mute: { page, on: false } });
  await until("it again", () => loud().length > then + 5);
  e.tell({ close: { page } });
  await e.heard("closed", page);
  await until("the end of a page that is gone", () => e.sounds.findLast((s) => s.page === page).samples.length === 0);
});

test(`an MP4 video ${h264 ? "plays, with its picture and its sound" : "says that it can't be played"}, as chromium.json has it`, async () => {
  const page = await e.open(at("/film"));
  await until("the video, or its error", () => e.js(page, "v.readyState >= 2 || v.error !== null"));
  if (!h264) return assert.equal(await e.js(page, "v.error?.code"), 4);
  await plays(page);
  // From another place in it, where a decoder starts afresh.
  await e.js(page, "v.currentTime = 2, 1");
  await until("the rest of it", () => e.js(page, "!v.seeking && v.currentTime > 2.2"));
  await until("its tone again", () => tone(page));
});

/** The film's tone, which is 440 Hz. */
const tone = async (page) => {
  const { pitch, loud } = JSON.parse(await e.js(page, "JSON.stringify(heard())"));
  return pitch > 420 && pitch < 460 && loud > 0.05;
};
const plays = async (page) => {
  await e.press(page, 50, 50);
  await until("a second of it", () => e.js(page, "v.currentTime > 1"));
  await until("its tone", () => tone(page));
  const began = Date.now();
  for (let i = 0; i < 14; i++) {
    const inside = await e.js(page, "(() => { const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d'); x.drawImage(v, 0, 0, 8, 8); const q = v.getVideoPlaybackQuality(); return JSON.stringify({ t: +v.currentTime.toFixed(2), canvas: [...x.getImageData(4, 4, 1, 1).data].join(), total: q.totalVideoFrames, dropped: q.droppedVideoFrames, ready: v.readyState, seeking: v.seeking, size: v.videoWidth + 'x' + v.videoHeight, vis: document.visibilityState }); })()", String);
    console.log("DIAG", Date.now() - began, e.color(page, 50, 50), inside);
    await wait(i < 6 ? 150 : 600);
  }
  await until("its green", () => {
    const [r, g, b] = (e.color(page, 50, 50) ?? "").split(",").map(Number);
    return g > 200 && r < 60 && b < 60;
  });
};

test("an MP4 video that a site hands over in parts plays, with its picture and its sound", { skip: !h264 }, async () => {
  const page = await e.open(at("/film-in-parts"));
  await until("the video", () => e.js(page, "v.readyState >= 2"));
  await plays(page);
});

test("sound in HE-AAC has its upper half too", { skip: !h264 }, async () => {
  const page = await e.open(at("/hiss"));
  await until("the sound", () => e.js(page, "v.readyState >= 2"));
  await e.press(page, 50, 50);
  await until("a second of it", () => e.js(page, "v.currentTime > 1"));
  // Without it there is nothing at all above 11 kHz.
  await until("what is above 12 kHz", async () => (await e.js(page, "heard().high")) > 0.05);
});

test("a site gets the sound of an MP4 file to work with", { skip: !h264 }, async () => {
  const page = await e.open(at("/film"));
  const got = await e.js(page, `fetch("/green.mp4").then((r) => r.arrayBuffer()).then((b) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(b)).then((b) => {
    const wave = b.getChannelData(0).slice(44100, 88200);
    return [Math.round(b.duration), wave.filter((w, i) => i && wave[i - 1] < 0 && w >= 0).length].join();
  }, String)`);
  assert.match(got, /^3,4[34]\d$/);
  // More at once than there are threads to wait on, as a game may have them.
  const many = await e.js(page, `fetch("/green.mp4").then((r) => r.arrayBuffer()).then((b) => Promise.all(Array.from({ length: 300 }, () => new OfflineAudioContext(1, 1, 44100).decodeAudioData(b.slice(0))))).then((all) => all.filter((b) => b.duration > 2.9).length, String)`);
  assert.equal(many, 300);
});

test(`the engine has ${h264 === true ? "" : "no "}decoders for H.264 and AAC of its own, as chromium.json has it`, () => {
  const library = { darwin: "../../Frameworks/Chromium Embedded Framework.framework/Chromium Embedded Framework", linux: "../libcef.so", win32: "../libcef.dll" }[process.platform];
  const all = readFileSync(path.resolve(program, library));
  // Names of options that only FFmpeg's two decoders have, and what OpenH264 logs.
  const said = ["enable_er", "nal_length_size", "dual_mono_mode", "[OpenH264]"].filter((word) => all.includes(word));
  assert.equal(said.length, h264 === true ? 4 : 0, said.join());
});

test("no page brings up a window of Chromium's own, or gets a yes that nobody gave", async () => {
  const page = await e.open("http://site.localhost/ask");
  const press = async (code) => {
    await e.js(page, `todo = () => { window.got = undefined; ${code} }, 1`);
    await e.press(page, 50, 50);
  };
  const got = (what) => until(what, () => e.js(page, "window.got"));
  await press("got = [confirm('Delete everything?'), prompt('Name?'), alert('Look')]");
  assert.deepEqual(await got("the boxes' answers"), [false, null, null]);
  assert.equal(e.said.filter((s) => s.page === page && s.said === "refused" && s.what === "dialog").length, 3);
  // A passkey: the page waits for one, and nobody is asked. One that wants it at once gets its refusal.
  await press("navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16), timeout: 1000 } }).then(() => got = 'given', (e) => got = e.name)");
  await wait(1500);
  assert.notEqual(await e.js(page, "String(window.got)"), "given");
  assert.equal(await e.js(page, "typeof PublicKeyCredential"), "undefined");
  await press("print(); got = 'went on'");
  assert.equal(await got("the end of printing"), "went on");
  for (const what of ["down", "up"]) e.tell({ mouse: { page, what, x: 60, y: 60, button: "right", clicks: 1 } });
  await wait(1500);
  assert.equal(await e.js(page, "1 + 1"), 2);
  assert.deepEqual(shown(processes(e.child.pid)), []);
});

test("nothing that Chromium asks about in a window of its own is there for a page", async () => {
  const page = await e.open("http://site.localhost/ask");
  assert.ok(await e.js(page, "isSecureContext"), "a page that could have them all");
  const gone = ["documentPictureInPicture", "showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker", "EyeDropper", "PaymentRequest", "IdentityCredential", "DigitalCredential", "PresentationRequest", "TCPSocket"];
  assert.deepEqual(await e.js(page, `${JSON.stringify(gone)}.filter((n) => n in window)`), []);
  assert.deepEqual(await e.js(page, "['share', 'hid', 'usb', 'serial', 'bluetooth', 'smartCard'].filter((n) => n in navigator)"), []);
  // The folder that a site has for itself stays: nobody is asked for that one.
  assert.equal(await e.js(page, "navigator.storage.getDirectory().then((d) => d.kind)"), "directory");
});

test("a page that asks for one all the same gets a no, and shows none", async () => {
  const page = await e.open("http://site.localhost/ask");
  // A film over all other windows, and the two that are left of what signs in, each with somebody's press.
  const press = async (code) => {
    await e.js(page, `todo = () => { window.got = undefined; (async () => ${code})().then(() => got = 'given', (e) => got = e.name) }, 1`);
    await e.press(page, 50, 50);
    await wait(1500);
    const got = await e.js(page, "String(window.got)");
    assert.notEqual(got, "given", code);
    assert.deepEqual(shown(processes(e.child.pid)), [], code);
  };
  await e.js(
    page,
    `(async () => {
      const c = document.createElement("canvas"); c.getContext("2d").fillRect(0, 0, 9, 9);
      film = Object.assign(document.createElement("video"), { srcObject: c.captureStream(), muted: true });
      document.body.append(film); await film.play();
    })()`,
  );
  await press("film.requestPictureInPicture()");
  await press("navigator.credentials.get({ identity: { providers: [{ configURL: 'http://site.localhost/x.json', clientId: '1' }] } }).then((c) => c ?? Promise.reject(new Error()))");
  await press("navigator.credentials.get({ digital: { requests: [{ protocol: 'openid4vp', data: {} }] } }).then((c) => c ?? Promise.reject(new Error()))");
});

test("no site is told the account of the user's computer", async () => {
  // Windows takes a name of one word for one of the user's own network, and signs in there by itself.
  const page = await e.open("http://intranet/ask");
  e.tell({ go: { page, url: "http://intranet/system-account" } });
  const said = (what) => e.said.filter((s) => s.page === page && s.said === what);
  const done = () => said("loaded").some((s) => s.url.endsWith("/system-account"));
  // When the user is asked, they say no.
  await until("the question or the page", () => done() || said("sign-in").length);
  for (const { n } of said("sign-in")) e.tell({ "sign-in": { page, n, given: null } });
  await until("the page", done);
  await e.js(page, "fetch('/system-account').then((r) => r.status)");
  assert.ok(accounts.length >= 2, `${accounts.length} requests, ${JSON.stringify(e.said.filter((s) => s.page === page))}`);
  assert.deepEqual(accounts.filter(Boolean), []);
});

test("Chromium looks no name up itself", { skip: process.platform !== "win32" && "the system's lock lets nothing out there" }, async () => {
  // Three that are there for examples. What Windows was asked for stays in its list for a while.
  const [known, page1, page2] = ["www.example.com", "www.example.org", "www.example.net"];
  execFileSync("ipconfig.exe", ["/flushdns"]);
  // It is gone from there when its time is over, which can be a second after it came.
  let before = [];
  for (let tries = 0; tries < 5 && !before.includes(known); tries++) {
    await lookup(known);
    before = lookedUp();
  }
  assert.ok(before.includes(known) && !before.includes(page1) && !before.includes(page2), `Windows' list has what was looked up: ${before}`);
  const page = await e.open("http://site.localhost/ask");
  await e.js(
    page,
    `(async () => {
      document.head.append(Object.assign(document.createElement("link"), { rel: "dns-prefetch", href: "//${page1}" }), Object.assign(document.createElement("link"), { rel: "preconnect", href: "https://${page1}" }));
      const c = new RTCPeerConnection({ iceServers: [{ urls: ["turn:${page2}?transport=tcp", "stun:${page2}", "turns:${page2}?transport=tcp"], username: "a", credential: "b" }] });
      c.createDataChannel("x"); await c.setLocalDescription();
    })()`,
  );
  // For the same reason it looks all the while, and not only at the end.
  for (const end = Date.now() + 5000; Date.now() < end; ) assert.deepEqual(lookedUp().filter((n) => n === page1 || n === page2), []);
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
  const files = written(e.folder);
  assert.ok(files.length, "Chromium's own files are there");
  for (const { file, bytes } of files) {
    // Nor which website it was.
    for (const secret of ["kept-by-page", "site.localhost", "site.test"]) assert.ok(!bytes.includes(secret) && !bytes.includes(Buffer.from(secret, "utf16le")), `${secret} in ${file}`);
  }
  const log = path.join(e.folder, "chrome_debug.log");
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "Chromium's log is empty");
});

test("a window that is sent to a blank page and written in is said to be there, not where it was", async () => {
  const page = await e.open("http://site.localhost/ask");
  await e.js(page, "todo = () => { window.other = open('/red'); }, 1");
  await e.press(page, 50, 50);
  const { page: other } = await until("the window", () => e.said.find((s) => s.said === "opened" && s.by === page));
  const arrived = () => e.said.filter((s) => s.page === other && s.said === "arrived").at(-1)?.url;
  await until("its page", () => arrived() === "http://site.localhost/red");
  await e.js(page, "other.location = 'about:blank', 1");
  await until("the blank page", () => arrived() === "about:blank");
  await until("words of who opened it", () => e.js(page, "other.document.body ? (other.document.write('made up'), true) : false"));
  assert.equal(await e.run(other, "document.body.innerText"), "made up");
  assert.equal(arrived(), "about:blank");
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
  for (const p of withPages(processes(e.child.pid))) process.kill(p.pid, "SIGKILL");
  await e.heard("crashed", page);
  e.tell({ go: { page, url: at("/red") } });
  await until("the page again", () => e.color(page, 5, 5) === "255,0,0");
});

test("an order that makes no sense changes nothing, and isn't repeated", async () => {
  e.tell("secret nonsense");
  e.tell({ close: { page: 9999 } });
  const page = await e.open(at("/red"));
  assert.equal(await e.js(page, "1 + 1"), 2);
  assert.doesNotMatch(e.errors(), /secret/);
});

test("it opens no port, whatever its command line says, and its pages are in a sandbox", async () => {
  await e.open(at("/red"));
  const all = processes(e.child.pid);
  assert.ok(all.length > 3, "its processes were found");
  assert.deepEqual(ports(all), []);
  const pages = withPages(all);
  assert.ok(pages.length, all.map((p) => p.command).join("\n"));
  for (const p of pages) assert.ok(lockedIn(p), p.command);
  // The question can be answered with a no: this program is in no sandbox.
  if (process.platform !== "darwin") assert.ok(!lockedIn({ pid: process.pid, command: "" }));
});

test("it ends when the app is gone", async () => {
  const other = start(proxy);
  await other.heard("ready");
  await other.open(at("/red"));
  const from = Date.now();
  other.child.stdin.end();
  assert.equal(await Promise.race([other.ended, wait(8000).then(() => "still there")]), 0);
  // It doesn't go on trying for two seconds to remove a folder that it can only empty. Windows can be slow by itself.
  if (process.platform !== "win32") assert.ok(Date.now() - from < 1500, `${Date.now() - from} ms`);
});

test("it doesn't start without a proxy on this computer", async () => {
  for (const first of [{ pages: "web", folder: "/tmp" }, { pages: "web", proxy: { address: "203.0.113.1:80", user: "a", password: "hunter2" }, folder: "/tmp" }, "nonsense hunter2"]) {
    const other = start(proxy, { first });
    assert.equal(await other.ended, 2);
    assert.doesNotMatch(other.errors(), /hunter2/);
  }
});

test("websites' cookies outlive the engine through the app alone, and nothing that websites store is on the disk", { timeout: 60_000 }, async () => {
  const later = Math.floor(Date.now() / 1000) + 9000;
  const cookie = (name, more) => ({ name, value: `${name}-in-memory-only`, domain: "site.test", path: "/", expires: later, ...more });
  const apart = cookie("apart", { domain: "site.localhost", secure: true, sameSite: "None", partitionKey: { topLevelSite: "http://other.localhost", hasCrossSiteAncestor: true } });
  const cookies = [cookie("stay"), cookie("below", { domain: ".site.test", httpOnly: true, sameSite: "Strict" }), cookie("whole", { domain: "site.localhost", secure: true }), apart, cookie("old", { expires: 1000 })];
  const values = (all) => all.map((c) => `${c.name}=${c.value}`).sort();
  const last = (one) => one.said.findLast((s) => s.said === "cookies")?.all;
  const sites = new Map();
  const first = start(proxy, { cookies, sites });
  await first.heard("ready");
  const page = await first.open(at("/got"));
  const got = (title) => title.split("; ").sort();
  assert.deepEqual(got(await first.js(page, "document.title")), ["below=below-in-memory-only", "stay=stay-in-memory-only"]);
  const other = await first.open("http://site.localhost/got");
  assert.deepEqual(got(await first.js(other, "document.title")), ["whole=whole-in-memory-only"], "one that counts only below another site");
  // Nor does what a website stores in another way.
  await first.js(other, `(async () => {
    localStorage.a = sessionStorage.a = "in-memory-only";
    await new Promise((done, no) => {
      const o = indexedDB.open("in-memory-only");
      o.onupgradeneeded = () => o.result.createObjectStore("s").put(new Blob(["in-memory-only".repeat(1e5)]), 1);
      [o.onsuccess, o.onerror] = [done, no];
    });
    await (await caches.open("in-memory-only")).put("/in-memory-only", new Response("in-memory-only".repeat(1e5)));
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle("in-memory-only", { create: true })).createWritable();
    await file.write("in-memory-only".repeat(1e5));
    await file.close();
  })()`);
  // After a read that took too long the engine rests ten seconds (`TIMES` times `READS_MS` in sites.rs), and gives one up after five (`LOST`).
  await until("the app has what it stores", () => JSON.stringify(sites.get("http://site.localhost") ?? "").includes("in-memory-only"), 15_000);
  await first.open(at("/sign-in"));
  await until("the new cookie", () => last(first)?.some((c) => c.name === "new"), 15_000);
  // From another browser. Chromium doesn't take a cookie with such a name.
  first.tell({ cookies: { n: 5, all: [cookie("brought"), cookie("no\r\nX: y")] } });
  assert.equal((await first.heard("took")).refused, 1);
  await until("the app has it", () => last(first).some((c) => c.name === "brought"), 15_000);
  // The app couldn't write them down, and gets the same again.
  const times = first.said.filter((s) => s.said === "cookies").length;
  first.tell("cookies-again");
  await until("them again", () => first.said.filter((s) => s.said === "cookies").length > times, 15_000);
  const its = written(first.folder).map(({ file, bytes }) => ({ file, text: bytes.toString("latin1") }));
  // Chromium's own store covers the values, but not whose they are.
  // None of these comes about by itself: a few digits do, in Chromium's checksums of its settings, which are the same on every Linux.
  const secrets = ["in-memory-only", "n3w-5312", "site.test", "site.localhost"];
  assert.deepEqual(its.flatMap(({ file, text }) => secrets.filter((s) => text.includes(s)).map((s) => `${s} in ${file}: ${JSON.stringify(text.slice(Math.max(0, text.indexOf(s) - 120), text.indexOf(s) + 120))}`)), [], "something of a website is on the disk");
  // What changed just before the end is told too.
  await first.js(page, `document.cookie = "end=here; max-age=9000"`);
  first.child.stdin.end();
  assert.equal(await first.ended, 0);
  const all = last(first);
  assert.deepEqual(values(all), ["apart=apart-in-memory-only", "below=below-in-memory-only", "brought=brought-in-memory-only", "end=here", "new=n3w-5312", "stay=changed", "whole=whole-in-memory-only"]);

  // What can't be read is left out, and stops neither the engine nor the others.
  const second = start(proxy, { cookies: [{ name: "half" }, "x", ...all] });
  await second.heard("ready");
  const back = await second.open(at("/got"));
  assert.deepEqual(got(await second.js(back, "document.title")), ["below=below-in-memory-only", "brought=brought-in-memory-only", "end=here", "new=n3w-5312", "stay=changed"]);
  assert.ok(!(await second.js(back, "document.cookie")).includes("n3w"), "a script reads what is only for the site's server");
  second.child.stdin.end();
  assert.equal(await second.ended, 0);
  const same = (list) => list.map((c) => JSON.stringify(c)).sort();
  assert.deepEqual(same(last(second)), same(all));
});

test("a website hears the languages the user reads, and a script the first", { timeout: 30_000 }, async () => {
  const one = start(proxy, { languages: ["de-AT", "fr"] });
  await one.heard("ready");
  const page = await one.open(at("/language"));
  assert.deepEqual([await one.js(page, "document.title"), await one.js(page, "navigator.language")], ["de-AT,de;q=0.9,fr;q=0.8", "de-AT"]);
  one.child.stdin.end();
  assert.equal(await one.ended, 0);
});

test("an engine that isn't to keep cookies says none, and neither does that of the user's own pages", { timeout: 40_000 }, async () => {
  const cookies = [{ name: "stay", value: "x", domain: "site.test", path: "/", expires: 9e9 }];
  for (const how of [{}, { pages: "local", cookies }]) {
    const one = start(proxy, how);
    await one.heard("ready");
    one.tell({ cookies: { n: 1, all: cookies } });
    assert.equal((await one.heard("took")).refused, 1);
    one.child.stdin.end();
    assert.equal(await one.ended, 0);
    assert.ok(!one.said.some((s) => s.said === "cookies"));
  }
});
