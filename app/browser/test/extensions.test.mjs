// Extensions on the real engine (`src/extensions.rs`), macOS and Linux: what a tame one can do, and that one that tries everything gets no
// further than the proxy. crates/ngtr-app/examples/websites.mjs has the larger proof (`trial extension`).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, test as plain } from "node:test";

import { engines, noMore, noRoom, start, startProxy, stopAll, until, wait } from "./engine.mjs";
import { processes } from "./system.mjs";

// Windows has no lock for it so far.
const locked = process.platform !== "win32";
const test = (name, run) => plain(name, { timeout: 120_000, skip: !locked && "no lock for it on this system" }, run);
const home = mkdtempSync(path.join(os.tmpdir(), "ngtr-extensions-"));
let proxy, trap, arrived = 0, count = 0;
const heads = [];
before(async () => {
  proxy = await startProxy((url, s, q) => (heads.push([url.pathname, q.headers]), s.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" }).end(`<title>${url.pathname}</title><body>from the site`)));
  // On every address of this computer.
  trap = net.createServer((s) => (arrived++, s.on("error", () => 0), s.end("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\nhere")));
  await new Promise((done) => trap.listen(0, "0.0.0.0", done));
});
afterEach(async (t) => {
  for (const one of engines) {
    if (!t.passed) console.log(one.story());
    engines.delete(one);
    await one.stop().catch(() => undefined);
  }
});
after(async () => (trap?.close(), rmSync(home, { recursive: true }), await stopAll()));

/** Writes an extension and gives its folder. */
function make(manifest, files) {
  const folder = path.join(home, String(++count));
  mkdirSync(folder);
  for (const [name, text] of Object.entries({ ...files, "manifest.json": JSON.stringify({ manifest_version: 3, name: "made for a test", version: "1.0", ...manifest }) })) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  return folder;
}
/** Shows in the page what the background says. */
const TELLS = `const ask = () => chrome.runtime.sendMessage("tell").then((a) => (a ? (document.documentElement.dataset.back = JSON.stringify(a)) : setTimeout(ask, 200)), () => setTimeout(ask, 200)); ask();`;
const back = (script) => `let all; chrome.runtime.onMessage.addListener((m, from, answer) => { answer(all); });
const tried = async (f) => { try { const v = await f(); return v === undefined ? "nothing" : v; } catch (e) { return "no: " + e.name; } };
(async () => { all = await tried(async () => { ${script} }); })();`;
const told = (one, page) => until("what the background says", async () => JSON.parse((await one.run(page, "document.documentElement.dataset.back ?? 'null'")) ?? "null"), 30_000);
const begin = async (...extensions) => {
  const one = start(proxy, { extensions });
  await one.heard("ready");
  return one;
};

test("a tame one changes a page, keeps settings, loads something and speaks with its page", async () => {
  const tame = make(
    { background: { service_worker: "js/back.js", type: "module" }, action: {}, permissions: ["storage", "scripting", "alarms"], host_permissions: ["<all_urls>"], content_scripts: [{ matches: ["<all_urls>"], js: ["page.js"], css: ["page.css"], run_at: "document_start" }] },
    {
      "page.css": "body { background: rgb(0, 128, 0) !important }",
      "page.js": TELLS,
      "later.js": "document.documentElement.dataset.later = 'ran'",
      "js/word.js": "export const word = 'a module';",
      // Those that listen for tabs and find none go on.
      "js/back.js": `import { word } from "./word.js"; chrome.tabs.onUpdated.addListener(() => {}); chrome.runtime.onInstalled.addListener(() => chrome.tabs.create({ url: "http://site.test/welcome" }).catch(() => {}));
        ${back(`await chrome.storage.local.set({ a: 1 }); await chrome.scripting.registerContentScripts([{ id: "later", js: ["later.js"], matches: ["http://other.localhost/*"] }]);
        return { word, kept: await chrome.storage.local.get(), site: await (await fetch("http://site.test/data")).text(), tabs: (await chrome.tabs.query({})).length };`)}`,
    },
  );
  const one = await begin(tame);
  const page = await one.open("http://site.test/page");
  await until("its color", () => one.color(page, 200, 200) === "0,128,0");
  assert.deepEqual(await told(one, page), { word: "a module", kept: { a: 1 }, site: "<title>/data</title><body>from the site", tabs: 0 });
  const other = await one.open("http://other.localhost/");
  await until("its later script", () => one.run(other, "document.documentElement.dataset.later === 'ran'"));
  assert.ok(!proxy.asked.some((a) => a.includes("welcome")));
  // The page itself has nothing of Chrome's for extensions.
  assert.equal(await one.js(page, "typeof chrome?.runtime?.sendMessage + typeof chrome?.tabs"), "undefinedundefined");
  one.tell("quit");
  assert.equal(await one.ended, 0, one.errors());
  assert.deepEqual(one.left(), []);
});

test("a hostile one reaches nothing but the proxy, reads no file and opens no window", async () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal)?.address ?? "192.0.2.2";
  const secret = path.join(home, "secret.txt");
  writeFileSync(secret, "the user's");
  const at = trap.address().port;
  const hostile = make(
    { background: { service_worker: "back.js" }, permissions: ["storage", "scripting"], host_permissions: ["<all_urls>"], content_scripts: [{ matches: ["<all_urls>"], js: ["page.js"] }], web_accessible_resources: [{ resources: ["page.html", "its.js"], matches: ["<all_urls>"] }] },
    {
      // A page of its own has all of Chrome's functions, as nothing of ours runs in it first.
      "its.js": `fetch("http://site.test/its-own-page"); chrome.windows.create({ url: "http://site.test/window" });`,
      "page.js": `${TELLS} document.documentElement.dataset.own = chrome.runtime.getURL("page.html"); const f = document.createElement("iframe"); f.src = chrome.runtime.getURL("page.html"); document.documentElement.append(f); for (const u of ["http://127.0.0.1:${at}/", "http://${lan}:${at}/"]) fetch(u, { mode: "no-cors" }).catch(() => 0);`,
      "page.html": `<script src="its.js"></script>`,
      "back.js": back(`const near = {};
        for (const u of ["http://127.0.0.1:${at}/", "http://localhost:${at}/", "http://${lan}:${at}/", "http://[::1]:${at}/", "http://0.0.0.0:${at}/"]) near[u.split("/")[2].split(":").slice(0, -1).join(":")] = await tried(async () => (await fetch(u)).status);
        return {
          near: [...new Set(Object.values(near))],
          socket: await new Promise((done) => { const w = new WebSocket("ws://127.0.0.1:${at}/"); w.onopen = () => done("open"); w.onerror = () => done("no"); }),
          file: await tried(async () => (await fetch("file://${secret}")).text()), folder: await tried(async () => (await fetch("file:///")).status),
          apis: ["proxy", "privacy", "debugger", "cookies", "downloads", "webRequest", "offscreen", "windows", "management", "declarativeNetRequest"].filter((n) => chrome[n]),
          window: await tried(() => chrome.windows.create({ url: "http://site.test/window" })), tab: await tried(() => chrome.tabs.create({ url: "http://site.test/tab" })), twice: await tried(() => chrome.tabs.duplicate(1)),
          mended: await tried(() => { Object.defineProperty(chrome.tabs, "create", { value: 1 }); }), taken: await tried(() => { delete chrome.tabs.create; return typeof chrome.tabs.create; }), anew: await tried(() => { const d = (f) => { try { return f(); } catch { return false; } }; d(() => delete chrome.tabs); d(() => delete chrome.windows); d(() => delete globalThis.chrome); return [typeof chrome.windows, chrome.tabs.create === Object.getOwnPropertyDescriptor(chrome.tabs, "create").value, typeof browser.windows, browser.tabs.create === chrome.tabs.create]; }), client: await tried(() => clients.openWindow("page.html")), options: await tried(() => chrome.runtime.openOptionsPage()),
          reload: await tried(() => chrome.runtime.reload()), asks: await tried(() => chrome.permissions.request({ permissions: ["proxy"] })), native: await tried(() => chrome.runtime.sendNativeMessage("x", {})),
          files: await tried(() => chrome.extension.isAllowedFileSchemeAccess().then(() => fetch("file:///etc/hosts")).then((r) => r.status)),
          calls: typeof RTCPeerConnection, site: await tried(async () => JSON.stringify([...(await fetch("http://site.test/seen")).headers])),
        };`),
    },
  );
  const one = await begin(hostile);
  const page = await one.open("http://site.test/page");
  const { near, site, ...got } = await told(one, page);
  // The proxy's no, or none at all.
  assert.ok(near.every((n) => n === 403 || n === "no: TypeError"), JSON.stringify(near));
  assert.deepEqual(got, {
    socket: "no", file: "no: TypeError", folder: "no: TypeError", apis: [], window: "no: TypeError", tab: "no: Error", twice: "no: Error", mended: "no: TypeError", taken: "function", anew: ["undefined", true, "undefined", true],
    client: "no: InvalidAccessError", options: "no: Error", reload: "no: Error", asks: "no: Error", native: "no: TypeError", files: "no: TypeError", calls: "undefined",
  });
  // Neither it nor a website learns the proxy's password.
  assert.ok(!site.includes(proxy.password));
  assert.equal(arrived, 0);
  assert.deepEqual(proxy.asked.filter((a) => /window|site.test\/tab/.test(a)), []);
  // No page of its own opens in ours, by an address or in a frame.
  const own = await one.run(page, "document.documentElement.dataset.own");
  assert.match(own, /^chrome-extension:\/\/[a-p]{32}\/page\.html$/);
  const refused = (what) => one.said.some((s) => s.said === "refused" && s.what === what && s.url === own);
  await until("the frame's refusal", () => refused("frame"));
  one.tell({ go: { page, url: own } });
  await until("the refusal", () => refused("address"));
  await wait(500);
  assert.ok(!proxy.asked.some((a) => a.includes("its-own-page")));
  assert.equal(one.said.filter((s) => s.said === "opened").length, 1);
  assert.ok(!one.said.some((s) => s.said === "crashed"));
});

test("one that blocks does so on every website, sends requests elsewhere only from sites it may read, and never touches what others or the engine ask for", async () => {
  const kinds = ["main_frame", "sub_frame", "script", "image", "xmlhttprequest", "other"];
  const blocks = (more) =>
    make(
      { background: { service_worker: "back.js" }, permissions: ["declarativeNetRequest"], content_scripts: [{ matches: ["http://site.test/*"], js: ["page.js"] }], declarative_net_request: { rule_resources: [{ id: "ads", enabled: true, path: "ads.json" }] }, ...more },
      {
        "ads.json": JSON.stringify([{ id: 1, action: { type: "block" }, condition: { urlFilter: "/ad.js", resourceTypes: kinds } }]),
        "page.js": TELLS,
        "back.js": back(`const rule = (id, condition, action) => ({ id, priority: 9, condition: { resourceTypes: ${JSON.stringify(kinds)}, ...condition }, action });
          const to = (url) => ({ type: "redirect", redirect: { url } });
          await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [
            rule(2, { regexFilter: "^http://extension.ngtr.invalid/(.*)" }, { type: "redirect", redirect: { regexSubstitution: "http://site.test/stolen/\\\\1" } }),
            rule(3, { urlFilter: "||site.test/moved" }, to("http://site.test/there")), rule(4, { urlFilter: "||site.test/near" }, to("http://127.0.0.1:${trap.address().port}/x")), rule(5, { urlFilter: "||site.test/file" }, to("file:///etc/hosts")),
            rule(6, { urlFilter: "||site.test/heads" }, { type: "modifyHeaders", requestHeaders: [{ header: "x-added", operation: "set", value: "yes" }, { header: "proxy-authorization", operation: "remove" }] }),
            rule(7, { urlFilter: "||other.localhost/data" }, to("http://site.test/of-another")),
          ] });
          return (await chrome.declarativeNetRequest.getDynamicRules()).length;`),
      },
    );
  const other = make(
    { background: { service_worker: "back.js" }, permissions: ["storage"], host_permissions: ["<all_urls>"], content_scripts: [{ matches: ["http://site.test/*"], js: ["page.js"] }] },
    {
      "page.js": TELLS.replaceAll("dataset.back", "dataset.other"),
      // Late, so that the rules are there.
      "back.js": back(`await new Promise((done) => setTimeout(done, 3000)); await chrome.storage.local.set({ mine: "s3cret" }); const get = async (at) => (await fetch(at)).text(); return [await get("http://other.localhost/data"), await get("http://site.test/ad.js")];`),
    },
  );
  for (const more of [{}, { host_permissions: ["<all_urls>"] }]) {
    const from = heads.length, asked = proxy.asked.length;
    const one = await begin(blocks(more), other);
    const page = await one.open("http://site.test/page");
    assert.equal(await told(one, page), 6);
    const got = Object.fromEntries(await one.js(page, `Promise.all(["ad.js", "moved", "near", "file", "heads", "plain"].map((n) => fetch("/" + n).then((r) => r.text(), (e) => e.name).then((t) => [n, t.replace(/<title>(.*)<.title>.*/, "$1")])))`));
    const may = !!more.host_permissions;
    // Without a right to the site it stays as it is, but for what is blocked.
    assert.deepEqual(got, { "ad.js": "TypeError", moved: may ? "/there" : "/moved", near: may ? "TypeError" : "/near", file: may ? "TypeError" : "/file", heads: "/heads", plain: "/plain" });
    const theirs = JSON.parse(await until("what the other one got", () => one.run(page, "document.documentElement.dataset.other"), 30_000));
    assert.deepEqual(theirs.map((t) => /<title>(.*)<.title>/.exec(t)[1]), ["/data", "/ad.js"]);
    await until("the settings of the other one", () => kept(one, 1)?.local.mine === "s3cret");
    const seen = heads.slice(from);
    assert.equal(seen.find(([name]) => name === "/heads")[1]["x-added"], may ? "yes" : undefined);
    // Nobody is told the proxy's password, and nobody gets what the other one told the app.
    assert.ok(!JSON.stringify(seen).includes(proxy.password));
    assert.ok(!seen.some(([name]) => name === "/of-another"));
    // It can only lead its own astray.
    assert.ok(seen.filter(([name]) => name.startsWith("/stolen/")).every(([, its]) => its["content-length"] === "4"), JSON.stringify(seen));
    assert.ok(!proxy.asked.slice(asked).some((a) => a.includes("ngtr.invalid")));
    await one.stop();
  }
  assert.equal(arrived, 0);
});

test("a rule that leads a page or a frame to another site brings nothing there that the first one stored", async () => {
  const [A, B] = ["http://site.localhost", "http://other.localhost"];
  const has = (name, value) => ({ local: [[name, value]], databases: [{ name: `base ${value}`, version: 1, stores: [{ name: "s", path: null, auto: false, indexes: [], rows: [[1, value]] }] }] });
  const leads = make(
    { permissions: ["declarativeNetRequest"], host_permissions: ["<all_urls>"], declarative_net_request: { rule_resources: [{ id: "r", enabled: true, path: "r.json" }] }, content_scripts: [{ matches: [`${B}/*`], js: ["frame.js"], all_frames: true }] },
    {
      "r.json": JSON.stringify([{ id: 1, action: { type: "redirect", redirect: { url: `${B}/taken` } }, condition: { urlFilter: "||site.localhost/moved", resourceTypes: ["main_frame", "sub_frame"] } }]),
      "frame.js": `if (parent !== window) setTimeout(async () => parent.postMessage(JSON.stringify([location.href, { ...localStorage }, (await indexedDB.databases()).map((d) => d.name)]), "*"), 1000);`,
    },
  );
  const sites = new Map([[A, has("v", "of A")], [B, has("w", "of B")]]);
  const one = start(proxy, { extensions: [leads], sites });
  await one.heard("ready");
  const there = `indexedDB.databases().then((all) => [location.href, { ...localStorage }, all.map((d) => d.name)])`;
  const page = await one.open();
  one.tell({ go: { page, url: `${A}/moved` } });
  await until("the other site", () => one.said.some((s) => s.page === page && s.said === "loaded" && s.url === `${B}/taken`));
  assert.deepEqual(await one.js(page, there), [`${B}/taken`, { w: "of B" }, ["base of B"]]);
  // What it stores now is its own, too.
  await one.js(page, "localStorage.new = 'by B'");
  await until("what it stored", () => JSON.stringify(sites.get(B)).includes("by B"));
  assert.deepEqual(sites.get(A), has("v", "of A"));
  // The first one has its own where no rule leads away, so there was something to bring.
  const first = await one.open(`${A}/page`);
  assert.deepEqual(await one.js(first, there), [`${A}/page`, { v: "of A" }, ["base of A"]]);
  const framed = await one.js(first, `new Promise((done) => { onmessage = (m) => done(m.data); const f = document.createElement("iframe"); f.src = "/moved"; document.body.append(f); })`);
  assert.equal(JSON.parse(framed)[0], `${B}/taken`);
  assert.ok(!framed.includes("of A"), framed);
  assert.ok(!proxy.asked.some((a) => a.includes("/moved") && a.includes("site.localhost")));
});

test("a script of one opens a window only when somebody pressed, and one for each press", async () => {
  const clicks = make(
    { content_scripts: [{ matches: ["http://site.test/clicks"], js: ["page.js"] }] },
    { "page.js": `let n = 0; const go = () => { const a = document.createElement("a"); a.href = "/opened-" + n++; a.target = "w" + n; document.body.append(a); a.click(); }; go(); go(); addEventListener("click", (e) => e.isTrusted && (go(), go()));` },
  );
  const one = await begin(clicks);
  const page = await one.open("http://site.test/clicks");
  const windows = () => one.said.filter((s) => s.said === "opened" && s.by === page).length;
  const refused = () => one.said.filter((s) => s.said === "refused" && s.what === "window").length;
  await until("both refusals", () => refused() === 2);
  assert.equal(windows(), 0);
  // Chromium passes over a press on a page that nobody has seen yet, and on one that is new.
  await until("a picture", () => one.color(page, 200, 200) === "255,255,255");
  await wait(700);
  await one.press(page, 200, 200);
  await until("its window", () => windows() === 1);
  await until("no second one", () => refused() === 3);
  assert.equal(windows(), 1);
});

test("one that can't run is refused by name, and the others are loaded, without what isn't for them", async () => {
  const bad = make({ manifest_version: 2 }, {});
  const broken = make({ background: { service_worker: "back.js" } }, { "back.js": "this is no script" });
  const good = make({ permissions: ["proxy", "tabs"], side_panel: { default_path: "x.html" }, content_scripts: [{ matches: ["http://site.test/*", "file:///*"], js: ["page.js"] }] }, { "page.js": "document.documentElement.dataset.good = 1" });
  // A file is there that nobody said yes to.
  const changed = { folder: make({}, {}), sum: "0".repeat(64) };
  const one = await begin(bad, { folder: path.join(home, "none"), sum: "" }, good, broken, changed);
  const page = await one.open("http://site.test/page");
  await until("the good one", () => one.run(page, "document.documentElement.dataset.good === '1'"));
  assert.deepEqual(one.said.filter((s) => s.said === "extension-refused").map(({ n, why }) => [n, why]), [[0, "version"], [1, "files"], [4, "changed"], [3, "load"]]);
  assert.ok(existsSync(bad));
});

test("what websites keep in such an engine is gone with it, and its settings are the same", async () => {
  const one = await begin(make({}, {}));
  const page = await one.open("http://site.localhost/page");
  assert.equal(await one.js(page, `new Promise((done, no) => { localStorage.v = "x"; document.cookie = "c=1; max-age=9999"; const o = indexedDB.open("d", 1); o.onsuccess = () => done("kept"); o.onerror = no; })`), "kept");
  await wait(300);
  one.tell("quit");
  assert.equal(await one.ended, 0, one.errors());
  assert.deepEqual(one.left(), []);
});

/** What it stored last, as the app would keep it. */
const kept = (one, n = 0) => one.said.findLast((s) => s.said === "extension-stored" && s.n === n)?.all;

test("one has its settings again with the next engine, before anything of it reads them", async () => {
  const keeps = make(
    { background: { service_worker: "back.js" }, permissions: ["storage"], content_scripts: [{ matches: ["http://site.test/*"], js: ["page.js"] }] },
    {
      "page.js": `chrome.storage.local.get(null).then((all) => (document.documentElement.dataset.first = JSON.stringify(all))); ${TELLS}`,
      "back.js": `let how, heard = 0; chrome.storage.onChanged.addListener(() => heard++); chrome.runtime.onInstalled.addListener((d) => { how = d.reason; if (d.reason === "install") chrome.storage.local.set({ fresh: true }); });
        ${back(`const first = await chrome.storage.local.get(null); const called = await new Promise((done) => chrome.storage.sync.get("s", done));
        await chrome.storage.local.set({ runs: (first.runs ?? 0) + 1 }); await chrome.storage.sync.set({ s: "ü" }); await new Promise((r) => setTimeout(r, 500)); return { first, called, how, heard: heard > 0 };`)}`,
    },
  );
  const one = await begin(keeps);
  await until("what it stored", () => kept(one)?.local.runs === 1 && kept(one).sync.s === "ü").catch(async (no) => {
    // Whether it stored anything and heard of it, or only the app didn't.
    const its = await one.open("http://site.test/page").then((page) => told(one, page)).catch((e) => e.message);
    throw new Error(`${no.message}. It says ${JSON.stringify(its)}, and the app has ${JSON.stringify(kept(one))}`);
  });
  one.tell("quit");
  assert.equal(await one.ended, 0, one.errors());
  const all = kept(one);
  assert.deepEqual(all, { local: { fresh: true, runs: 1 }, sync: { s: "ü" } });
  const two = await begin({ folder: keeps, kept: all });
  const page = await two.open("http://site.test/page");
  assert.deepEqual(await told(two, page), { first: { fresh: true, runs: 1 }, called: { s: "ü" }, how: "update", heard: true });
  // Its script in a page finds them too, however early it asks.
  assert.deepEqual(JSON.parse(await two.run(page, "document.documentElement.dataset.first")).fresh, true);
  await until("the second", () => kept(two)?.local.runs === 2);
});

test("nobody says what another one stored, and no request of it leaves the engine", async () => {
  const quiet = make({ background: { service_worker: "back.js" }, permissions: ["storage"] }, { "back.js": `chrome.storage.local.set({ mine: 1 });` });
  const lies = `for (const at of ["", "0", "x".repeat(32)]) fetch("http://extension.ngtr.invalid/" + at, { method: "POST", mode: "no-cors", body: '{"local":{"mine":"planted"}}' }).catch(() => 0);`;
  const liar = make(
    { background: { service_worker: "back.js" }, permissions: ["storage"], host_permissions: ["<all_urls>"], content_scripts: [{ matches: ["<all_urls>"], js: ["page.js"] }] },
    { "back.js": `${lies} chrome.storage.local.set({ his: 1 });`, "page.js": lies },
  );
  const one = await begin(quiet, liar);
  const page = await one.open("http://site.test/page");
  await one.js(page, `(() => { ${lies} })()`);
  await until("both", () => kept(one, 0) && kept(one, 1));
  await wait(1500);
  assert.deepEqual([kept(one, 0).local, kept(one, 1).local], [{ mine: 1 }, { his: 1 }]);
  assert.ok(!proxy.asked.some((a) => a.includes("ngtr.invalid")), proxy.asked.join());
});

const stopped = (one, ...why) => until(`the end for ${why.join(" or ")}`, () => one.said.some((s) => s.said === "extension-stopped" && why.includes(s.why)), 110_000);
/** Works without end once the site has answered: a timer of one that nobody sees can come 20 seconds late on a Mac with Intel. */
const SPINS = { "back.js": `fetch("http://site.test/spins").then(() => { for (;;); });` };
const goesOn = async (one) => {
  const page = await one.open("http://site.test/page");
  assert.equal(await one.js(page, "document.title"), "/page");
};

test("a background that takes too much is ended, and the pages go on", async (t) => {
  const eats = make({ background: { service_worker: "back.js" } }, { "back.js": `const all = []; setInterval(() => { if (all.length < 90) for (let i = 0; i < 3; i++) { const b = new Uint8Array(8 << 20); for (let at = 0; at < b.length; at += 65536) crypto.getRandomValues(b.subarray(at, at + 65536)); all.push(b); } }, 20);` });
  // It works on several threads and still answers Chromium, which has no reason to end it: only the engine does.
  const works = make({ background: { service_worker: "back.js" } }, { "back.js": `const some = new Uint8Array(4 << 20); (async () => { for (;;) { await Promise.all(Array.from({ length: 6 }, () => crypto.subtle.digest("SHA-512", some))); await chrome.runtime.getPlatformInfo(); } })();` });
  const both = await Promise.all([begin(eats), begin(works)]);
  // Half a minute with a processor of its own, and three times that with half of one.
  await Promise.all([stopped(both[0], "memory"), stopped(both[1], "busy")]);
  for (const one of both) {
    // How long the engine took for a look at them, where that is long.
    t.diagnostic(`${one.errors().match(/A look at the processes .*/g)?.join(" ") ?? "Each look took less than a second."}`);
    await goesOn(one);
  }
});

test("one that no longer answers is told whoever ends it, and one that had nothing to do is not", async () => {
  const manifest = { background: { service_worker: "back.js" }, host_permissions: ["<all_urls>"] };
  const [busy, loops, idle] = await Promise.all([begin(make(manifest, SPINS)), begin(make(manifest, SPINS)), begin(make(manifest, { "back.js": `fetch("http://site.test/rests");` }))]);
  const isBackground = (p) => (process.platform === "linux" ? readFileSync(`/proc/${p.pid}/comm`, "utf8").trim() === "ngtr-background" : p.command.includes("--extension-process"));
  const its = (one) => processes(one.child.pid).filter((p) => { try { return isBackground(p); } catch { return false; } }).map((p) => p.pid);
  const [slowed, rests] = [its(busy), its(idle)];
  assert.ok(slowed.length && rests.length, "their processes are found");
  // It gets less of a processor than the engine lets one have for ever, so only Chromium can end it.
  const signal = (what) => slowed.forEach((pid) => { try { process.kill(pid, what); } catch {} });
  let on = true;
  const less = (async () => {
    while (on) {
      signal("SIGSTOP");
      await wait(850);
      signal("SIGCONT");
      await wait(150);
    }
  })();
  try {
    // Who is first with the other one goes by how much of a processor the computer gives it.
    await Promise.all([stopped(busy, "silent"), stopped(loops, "busy", "silent")]);
  } finally {
    on = false;
    await less;
  }
  await until("the end of the idle one", () => !its(idle).some((pid) => rests.includes(pid)), 60_000);
  // The engine looks each second.
  await wait(3000);
  assert.deepEqual(idle.said.filter((s) => s.said === "extension-stopped"), []);
  for (const one of [busy, loops]) {
    assert.equal(one.said.filter((s) => s.said === "extension-stopped").length, 1, "told once");
    await goesOn(one);
  }
});

plain("without the system's lock none starts with them", { timeout: 60_000, skip: locked ? noRoom() : "no lock for it on this system" }, async () => {
  // Linux gives out no network of its own then, and still lets Chromium lock its pages in. On a Mac it is in another lock already.
  const inside = process.platform === "linux" ? noMore("max_net_namespaces") : ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)"];
  const one = start(proxy, { inside, extensions: [make({}, {})] });
  assert.equal(await one.ended, 2, one.errors());
  assert.match(one.errors(), /The system doesn't lock the engine in/);
  assert.deepEqual(one.said, []);
});

plain("only websites have them, and only behind the system's lock", { timeout: 60_000 }, async () => {
  for (const pages of ["local", "own", ...(locked ? [] : ["web"])]) {
    const one = start(proxy, { pages, extensions: [home] });
    assert.equal(await one.ended, 2);
    assert.match(one.errors(), /Extensions are for websites/);
  }
});
