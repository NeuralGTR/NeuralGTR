// What websites keep in localStorage and IndexedDB, between two engines: through the app alone, each site its own, and without the
// site ever noticing.
import assert from "node:assert/strict";
import { after, afterEach, before, test as plain } from "node:test";

import { engines, start, startProxy, stopAll, until, wait, written } from "./engine.mjs";

const test = (name, run) => plain(name, { timeout: 120_000 }, run);
const WORKER = `oninstall = () => skipWaiting(); onactivate = (e) => e.waitUntil(clients.claim());
  onmessage = async (e) => e.source.postMessage((await clients.matchAll({ includeUncontrolled: true, type: "all" })).length)`;
const NOTING = `oninstall = () => skipWaiting(); onactivate = (e) => e.waitUntil(clients.claim());
  onfetch = (e) => e.respondWith(fetch("/saw-" + (new URL(e.request.url).pathname.slice(1) || "page")).then(() => fetch(e.request)))`;
const asked = [];
const site = (url, s) => {
  asked.push(`${url.host}${url.pathname}`);
  if (url.pathname === "/worker.js") return s.writeHead(200, { "content-type": "text/javascript" }).end(WORKER);
  if (url.pathname === "/noting.js") return s.writeHead(200, { "content-type": "text/javascript" }).end(NOTING);
  if (url.pathname === "/moved") return s.writeHead(302, { location: "http://other.localhost/" }).end();
  if (url.pathname === "/signed-out") return s.writeHead(200, { "content-type": "text/html", "clear-site-data": '"storage"' }).end("<title>out</title>");
  if (url.pathname === "/walled") return s.writeHead(200, { "content-type": "text/html", "content-security-policy": "sandbox allow-scripts" }).end("<title>walled</title>");
  const frame = url.searchParams.get("frame");
  // What it finds before anything else of it runs.
  s.writeHead(200, { "content-type": "text/html" }).end(`<title>none</title><script>document.title = localStorage.v ?? "none"</script>${frame ? `<iframe src="${frame}"></iframe>` : ""}`);
};
const A = "http://site.localhost", B = "http://other.localhost";

let proxy;
before(async () => (proxy = await startProxy(site)));
afterEach(async (t) => {
  for (const one of engines) {
    if (!t.passed) console.log(one.story());
    engines.delete(one);
    await one.stop().catch(() => undefined);
  }
});
after(stopAll);

const begin = async (sites) => {
  const one = start(proxy, { sites });
  await one.heard("ready");
  return one;
};
const end = async (one) => {
  one.child.stdin.end();
  assert.equal(await one.ended, 0, one.errors());
};
const has = (sites, of, text) => until(`the app has ${text} of ${of}`, () => JSON.stringify(sites.get(of) ?? null).includes(text));
const title = (one, page) => one.js(page, "document.title");
/** Puts all kinds of values in a database, and says them. */
const FILL = `(async () => {
  const o = indexedDB.open("all", 3);
  o.onupgradeneeded = () => {
    const s = o.result.createObjectStore("one", { keyPath: "id", autoIncrement: true });
    s.createIndex("by name", ["name", "id"], { unique: true });
    s.createIndex("tags", "tags", { multiEntry: true });
    o.result.createObjectStore("two");
  };
  await new Promise((done, no) => ([o.onsuccess, o.onerror] = [done, no]));
  const t = o.result.transaction(["one", "two"], "readwrite"), round = { name: "round" };
  round.self = round; round.also = [round, , "hole"]; round.also.extra = 1;
  t.objectStore("one").put({ name: "ada", tags: ["x", "y"] });
  const buffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  const proto = JSON.parse('{"__proto__": {"a": 1}}');
  for (const [k, v] of [["round", round], ["numbers", [NaN, -0, Infinity, 1.5, -(2n ** 70n), undefined, null, true]],
    ["dates", [new Date(5), new Date(NaN)]], ["words", ["\\ud800", "\\u0000", "\\u2028", "<\\/script>"]], ["more", new Map([[{ a: 1 }, new Set([1, "b"])]])],
    ["bytes", [new Uint8Array(buffer, 2, 3), new Float32Array(buffer), new DataView(buffer, 1, 2), buffer]], ["wrapped", [Object(1), Object("s"), Object(false), /a+/giu]],
    ["file", [new File(["hello"], "a.txt", { type: "text/plain", lastModified: 7 }), new Blob([buffer])]], ["proto", proto], [[1, new Date(3), "k"], "a key of parts"]]) t.objectStore("two").put(v, k);
  await new Promise((done, no) => ([t.oncomplete, t.onabort] = [done, no]));
  o.result.close();
})()`;
/** The same, whatever engine it is in. */
const SHOW = `(async () => {
  const o = indexedDB.open("all"); await new Promise((done) => (o.onsuccess = done));
  const db = o.result, t = db.transaction(["one", "two"]), got = (r) => new Promise((done) => (r.onsuccess = () => done(r.result)));
  const one = t.objectStore("one"), two = t.objectStore("two");
  const [rows, keys, all, index, tag] = [await got(one.getAll()), await got(two.getAllKeys()), await got(two.getAll()), await got(one.index("by name").get(["ada", 1])), await got(one.index("tags").get("y"))];
  const v = Object.fromEntries(keys.map((k, i) => [String(k?.length === 3 ? "parts" : k), all[i]])), r = v.round, b = v.bytes;
  db.close();
  const [file, blob] = v.file;
  return JSON.stringify([db.version, one.autoIncrement, one.keyPath, one.index("by name").unique, one.index("tags").multiEntry, rows, index, tag,
    r.self === r, r.also[0] === r, 1 in r.also, r.also.length, r.also.extra, v.numbers.map((n) => (Object.is(n, -0) ? "-0" : String(n))),
    v.dates.map((d) => d.getTime()), v.words.map((w) => w.length + ":" + w.charCodeAt(0)), v.words[3], [...v.more].map(([k, s]) => [k, [...s]]),
    [...b[0]], b[0].buffer === b[3], b[1].buffer === b[3], b[1].length, b[2].constructor.name, b[2].byteOffset, b[2].byteLength,
    v.wrapped.map((w) => typeof w + w), file.name, file.type, file.lastModified, await file.text(), blob instanceof File, blob.size, Object.hasOwn(v.proto, "__proto__"), v.proto.a === undefined, v.parts]);
})()`;

test("what a site stores is there in the next engine, the same, before anything of the site runs", async () => {
  const sites = new Map();
  const first = await begin(sites);
  const page = await first.open(`${A}/`);
  assert.equal(await title(first, page), "none");
  await first.js(page, `(localStorage.v = "s1te-4411", localStorage.odd = "\\ud800", sessionStorage.gone = 1)`);
  await first.js(page, FILL);
  const before = await first.js(page, SHOW);
  await has(sites, A, "s1te-4411");
  await has(sites, A, "a key of parts");
  // Another site has none of it, nor has the same one by another name.
  const other = await first.open(`${B}/`);
  assert.deepEqual([await title(first, other), await first.js(other, "indexedDB.databases().then((d) => d.length)")], ["none", 0]);
  await first.js(other, `localStorage.v = "0ther-7733"`);
  await has(sites, B, "0ther-7733");
  assert.ok(!JSON.stringify(sites.get(B)).includes("4411"));
  for (const { file, bytes } of written(first.folder)) for (const secret of ["s1te-4411", "0ther-7733", "site.localhost"]) assert.ok(!bytes.includes(secret), `${secret} in ${file}`);
  // What changed just before the end is told too.
  await first.js(page, `localStorage.last = "l4st"`);
  await end(first);
  assert.match(JSON.stringify(sites.get(A)), /l4st/);
  assert.doesNotMatch(JSON.stringify(sites.get(A)), /gone/);

  asked.length = 0;
  const second = await begin(sites), kept = structuredClone(sites.get(A));
  // In a page that has nothing but the empty one behind it: Chromium keeps that only when it was there before the next one is wanted.
  const back = await second.open();
  await second.heard("loaded", back);
  second.tell({ go: { page: back, url: `${A}/` } });
  await until("the site", () => title(second, back).then((t) => t === "s1te-4411", () => false));
  assert.deepEqual(asked.filter((a) => a.startsWith("site.localhost/") && !a.endsWith("favicon.ico")), ["site.localhost/"], "our own page asked the site for something");
  assert.equal(await second.js(back, SHOW), before);
  assert.deepEqual(await second.js(back, "[localStorage.odd.charCodeAt(0), localStorage.length, sessionStorage.length, history.length]"), [0xd800, 3, 0, 2]);
  assert.equal(second.said.filter((s) => s.said === "opened").length, 1, "the app hears of our own page");
  // A new row gets the next number, as it would have.
  await end(second);
  assert.deepEqual(sites.get(A), kept);
});

test("a site can't tell that it is read: its worker counts one page, and what it replaced isn't called", async () => {
  const sites = new Map([[A, { local: [["v", "old"]], databases: [] }]]);
  const one = await begin(sites);
  const page = await one.open(`${A}/`);
  assert.equal(await title(one, page), "old");
  await one.js(page, FILL);
  await one.js(page, `navigator.serviceWorker.register("/worker.js").then(() => navigator.serviceWorker.ready).then(() => navigator.serviceWorker.controller || new Promise((done) => (navigator.serviceWorker.oncontrollerchange = done))).then(() => 1)`);
  // It watches for anybody who touches its storage, its page or its names, and counts its pages all the time.
  await one.js(page, `(() => {
    window.noticed = []; window.most = 0;
    const real = Storage.prototype.setItem, storage = localStorage;
    window.write = (k, v) => real.call(storage, k, v);
    navigator.serviceWorker.onmessage = (e) => (most = Math.max(most, e.data));
    navigator.serviceWorker.startMessages();
    setInterval(() => navigator.serviceWorker.controller.postMessage(1), 5);
    window.names = new Set(Reflect.ownKeys(window));
    for (const o of [Storage, IDBFactory, IDBObjectStore, IDBDatabase, IDBTransaction, IDBCursor, IDBRequest, Blob, Array, Map, Set, Date, RegExp, Uint8Array, String])
      for (const k of Object.getOwnPropertyNames(o.prototype)) {
        const d = Object.getOwnPropertyDescriptor(o.prototype, k);
        if (o === Array || o === Map || o === Set || o === String || o === Date || k === "constructor") { if (k !== "toBase64") continue; }
        if (typeof d.value === "function") o.prototype[k] = function () { noticed.push(o.name + "." + k); throw 1; };
        else if (d.get && d.configurable) Object.defineProperty(o.prototype, k, { get() { noticed.push(o.name + "." + k); throw 1; } });
      }
    for (const k of ["localStorage", "indexedDB"]) Object.defineProperty(window, k, { get() { noticed.push(k); throw 1; } });
    for (const k of ["toJSON", "name", "path", "rows", "result"]) Object.defineProperty(Object.prototype, k, { get() { noticed.push("a value's " + k); }, configurable: true });
    // The test's own answer to this script uses it once.
    let mine = true;
    JSON.stringify = new Proxy(JSON.stringify, { apply: (f, t, a) => (mine || noticed.push("JSON"), (mine = false), Reflect.apply(f, t, a)) });
    for (const n of ["error", "unhandledrejection", "securitypolicyviolation", "storage", "versionchange"]) addEventListener(n, (e) => noticed.push("event " + n));
    new MutationObserver((all) => noticed.push(...all.flatMap((m) => [...m.addedNodes]).filter((n) => n.nodeName !== "SCRIPT").map((n) => "node " + n.nodeName))).observe(document, { childList: true, subtree: true });
  })()`);
  // It says what it saw without using anything it replaced.
  const saw = () => one.run(page, `new Promise((done) => {
    const s = document.createElement("script");
    s.textContent = 'document.currentScript.dataset.saw = noticed.join() + "|" + most + "|" + Reflect.ownKeys(window).filter((k) => !names.has(k) && k !== "names").map(String).join()';
    document.documentElement.append(s); done(s.dataset.saw);
  })`);
  const write = (v) => one.run(page, `(() => { const s = document.createElement("script"); s.textContent = 'write("v", "${v}")'; document.documentElement.append(s); })()`);
  await write("n3w-1290");
  await has(sites, A, "n3w-1290");
  await write("n3w-1291");
  await has(sites, A, "n3w-1291");
  assert.match(JSON.stringify(sites.get(A)), /a key of parts/);
  assert.equal(await saw(), "|1|");
  assert.deepEqual(one.said.filter((s) => s.said === "console" && s.level !== "info"), []);
});

test("what a site takes away is gone at once, and doesn't come back", async () => {
  const sites = new Map([[A, { local: [["v", "s3ssion"], ["w", "stays"]], databases: [] }]]);
  const one = await begin(sites);
  const page = await one.open(`${A}/`);
  assert.equal(await title(one, page), "s3ssion");
  await wait(2500);
  await one.js(page, `localStorage.removeItem("v")`);
  one.child.stdin.end();
  await one.ended;
  assert.deepEqual(sites.get(A)?.local, [["w", "stays"]]);
  // The same when the engine has no time to say more.
  sites.set(A, { local: [["v", "s3ssion"]], databases: [] });
  const two = await begin(sites);
  const its = await two.open(`${A}/`);
  await two.js(its, `localStorage.clear()`);
  await until("it is gone", () => !sites.has(A), 1000);
  // By the server, when nobody's script did anything.
  sites.set(B, { local: [["v", "s3ssion"]], databases: [] });
  const other = await two.open(`${B}/`);
  assert.equal(await title(two, other), "s3ssion");
  two.tell({ go: { page: other, url: `${B}/signed-out` } });
  await until("the server's word counts", () => !sites.has(B));
});

test("a database that changes or goes is never held up, and what is left of it is kept", async () => {
  const sites = new Map();
  const one = await begin(sites);
  const page = await one.open(`${A}/`);
  await one.js(page, FILL);
  await has(sites, A, "a key of parts");
  const slowest = await one.js(page, `(async () => {
    let most = 0;
    for (let n = 4; n < 40; n++) {
      const from = performance.now(), o = indexedDB.open("all", n);
      o.onupgradeneeded = () => o.transaction.objectStore("two").put("v" + n, "version");
      await new Promise((done, no) => ([o.onsuccess, o.onerror] = [done, no]));
      o.result.close(); most = Math.max(most, performance.now() - from);
      await new Promise((r) => setTimeout(r, 60));
    }
    const from = performance.now(), d = indexedDB.deleteDatabase("all");
    await new Promise((done, no) => ([d.onsuccess, d.onerror] = [done, no]));
    return Math.max(most, performance.now() - from);
  })()`);
  assert.ok(slowest < 1000, `${slowest} ms`);
  await until("nothing is left", () => !sites.has(A));
  assert.equal(await one.js(page, "indexedDB.databases().then((d) => d.length)"), 0, "one was made by looking");
});

test("a site whose data came too late, or can't be opened or read, is left alone", async () => {
  const mine = { local: [["v", "mine"]], databases: [] };
  const bad = [
    [{ local: [["v"]], databases: [] }, "not ours"],
    [{ local: [["v", "part"]], databases: [{ name: "d", version: 1, stores: [{ name: "s", path: null, auto: false, indexes: [], rows: [[1, ["?", 1]]] }] }] }, "a kind that there isn't"],
    [{ local: [["v", "part"]], databases: [{ name: "a", version: 1, stores: [] }, { name: "b", version: 1, stores: [{ name: "s", path: null, auto: false, indexes: [], rows: [[true, 1]] }] }] }, "a key that can't be one"],
  ].map(([all, why]) => [(of, tell) => tell({ site: { site: of, all } }), why]);
  for (const [wanted, why] of [[() => undefined, "nothing came"], [(of, tell) => setTimeout(() => tell({ site: { site: of, all: mine } }), 2600), "late"], [(of, tell) => tell({ site: { site: of, shut: true } }), "shut"], ...bad]) {
    const sites = new Map();
    sites.wanted = wanted;
    const one = await begin(sites);
    const began = Date.now();
    const page = await one.open(`${A}/`);
    assert.ok(Date.now() - began < 5000, why);
    await wait(why === "late" ? 1500 : 0);
    assert.deepEqual([await title(one, page), await one.js(page, "localStorage.length"), await one.js(page, "indexedDB.databases().then((d) => d.length)")], ["none", 0, 0], why);
    await one.js(page, `localStorage.v = "new"`);
    await one.open(`${A}/again`);
    await end(one);
    assert.deepEqual(one.said.filter((s) => s.said === "site"), [], why);
  }
});

test("a site that is there in a frame of its own site, or after a redirect, has its data, and one in another's frame isn't asked for", async () => {
  const sites = new Map([["http://below.site.localhost", { local: [["v", "below"]], databases: [] }], [B, { local: [["v", "moved"]], databases: [] }]]);
  const one = await begin(sites);
  const wanted = () => one.said.filter((s) => s.said === "site-wanted").map((s) => s.site);
  const page = await one.open();
  one.tell({ go: { page, url: `${A}/moved` } });
  await until("where it went", async () => (await title(one, page).catch(() => "")) === "moved");
  assert.deepEqual(wanted(), [A, B]);
  await one.open(`${B}/?frame=http://site.test/`);
  await wait(500);
  assert.deepEqual(wanted(), [A, B]);
  await one.open(`${A}/?frame=http://below.site.localhost/framed`);
  await until("its frame", () => asked.includes("below.site.localhost/framed"));
  assert.deepEqual(wanted(), [A, B, "http://below.site.localhost"]);
  const below = await one.open("http://below.site.localhost/");
  assert.equal(await title(one, below), "below");
});

test("more than may be kept isn't, nor a database with something that can't be copied", async () => {
  const sites = new Map();
  const one = await begin(sites);
  const page = await one.open(`${A}/`);
  await one.js(page, `(async () => {
    localStorage.v = "small";
    const o = indexedDB.open("keys"); o.onupgradeneeded = () => o.result.createObjectStore("s");
    await new Promise((done) => (o.onsuccess = done));
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const t = o.result.transaction("s", "readwrite"); t.objectStore("s").put("readable", 1); t.objectStore("s").put(key, 2);
    await new Promise((done) => (t.oncomplete = done));
  })()`);
  await has(sites, A, "small");
  await wait(1500);
  assert.deepEqual(sites.get(A), { local: [["v", "small"]], databases: [] });
  await one.js(page, `(async () => {
    const o = indexedDB.open("large"); o.onupgradeneeded = () => o.result.createObjectStore("s").put("x".repeat(11e6), 1);
    await new Promise((done) => (o.onsuccess = done));
  })()`);
  await until("it is too much", () => !sites.has(A));
});

test("a page of the site that has no storage takes nothing from it, and nor does one that hangs or crashes", async () => {
  const sites = new Map([[A, { local: [["v", "s3ssion"]], databases: [] }]]);
  const one = await begin(sites);
  const walled = await one.open(`${A}/walled`);
  assert.equal(await one.js(walled, `(() => { try { return localStorage.v; } catch (e) { return e.name; } })()`), "SecurityError");
  await wait(1500);
  // Another page of the site is read all the same.
  const page = await one.open(`${A}/`);
  assert.equal(await title(one, page), "s3ssion");
  await one.js(page, `localStorage.w = "m0re"`);
  await has(sites, A, "m0re");
  one.tell({ close: { page: walled } });
  await one.heard("closed", walled);
  await one.run(page, `(() => { const s = document.createElement("script"); s.textContent = "setTimeout(() => { localStorage.x = 'n3ver'; for (;;); }, 50)"; document.documentElement.append(s); })()`);
  await wait(1500);
  one.tell({ close: { page } });
  await one.heard("closed", page);
  assert.match(JSON.stringify(sites.get(A)), /s3ssion.*m0re/);
  // What it took away before that is gone all the same.
  const last = await one.open(`${A}/`);
  await one.run(last, `(() => { const s = document.createElement("script"); s.textContent = "localStorage.removeItem('v'); setTimeout(() => { for (;;); }, 50)"; document.documentElement.append(s); })()`);
  await until("it is gone", () => !JSON.stringify(sites.get(A) ?? "").includes("s3ssion"), 3000);
});

test("what the app has of a site stays when a change can't be read, or not in time", async () => {
  // Its work is in a database, and it changes that.
  const work = () => ({ local: [["v", "s3ssion"]], databases: [{ name: "work", version: 1, stores: [{ name: "s", path: null, auto: false, indexes: [], rows: [[1, "l0ng ago"]] }] }] });
  const change = (then) => `(() => { const o = indexedDB.open("work"); o.onsuccess = () => { const t = o.result.transaction("s", "readwrite"), s = t.objectStore("s"); s.put("n3w", 2); ${then} }; })()`;
  const ways = {
    "it hangs, and is closed": [change("t.oncomplete = () => { for (;;); };"), (one, page) => one.tell({ close: { page } })],
    "it hangs, and the engine ends": [change("t.oncomplete = () => { for (;;); };"), (one) => one.child.stdin.end()],
    // Nobody can read a database meanwhile, and the engine stops trying after half a second.
    "it goes on writing": [change("const end = Date.now() + 3000, on = () => { if (Date.now() < end) s.put(1, 3).onsuccess = on; }; on();"), () => undefined],
    "it is left at once": [change(""), (one, page) => one.tell({ go: { page, url: `${B}/` } })],
  };
  for (const [why, [does, then]] of Object.entries(ways)) {
    const sites = new Map([[A, work()]]);
    const one = await begin(sites), page = await one.open(`${A}/`);
    assert.equal(await title(one, page), "s3ssion", why);
    await wait(1500);
    const from = one.said.length;
    await one.run(page, `(() => { const s = document.createElement("script"); s.textContent = ${JSON.stringify(does)}; document.documentElement.append(s); })()`);
    await wait(why === "it is left at once" ? 0 : 1000);
    then(one, page);
    await wait(2000);
    if (one.child.exitCode === null) one.child.stdin.end();
    await one.ended;
    for (const { all } of one.said.slice(from).filter((s) => s.said === "site")) assert.match(JSON.stringify(all ?? null), /s3ssion.*l0ng ago/, why);
    assert.match(JSON.stringify(sites.get(A) ?? null), /s3ssion.*l0ng ago/, why);
  }
});

/** Changes what a site keeps in both places, and says so once it is written. */
const CHANGE = `(() => new Promise((done, no) => {
  localStorage.v = "n3w-local";
  const o = indexedDB.open("work", 1);
  o.onupgradeneeded = () => o.result.createObjectStore("s");
  o.onerror = no;
  o.onsuccess = () => { const t = o.result.transaction("s", "readwrite"); t.objectStore("s").put("n3w-work", 1); t.oncomplete = () => (o.result.close(), done(1)); };
}))()`;

test("what a site stored right before it is left is kept, however it is left, and whatever comes right after", async () => {
  const go = (url) => (one, page) => one.tell({ go: { page, url } });
  // What a page does by itself comes with the change, so that nothing is in between.
  const itself = (what) => [`${CHANGE}.then(() => { ${what} })`, () => undefined];
  const ways = {
    "the address bar": [CHANGE, go(`${B}/`)],
    "back": [CHANGE, (one, page) => one.tell({ move: { page, to: "back" } }), "back"],
    "forward": [CHANGE, (one, page) => one.tell({ move: { page, to: "forward" } }), "forward"],
    "a link": itself(`const a = document.createElement("a"); a.href = "${B}/"; document.body.append(a); a.click();`),
    "its own script": itself(`location = "${B}/";`),
    "an address that isn't there": [CHANGE, go("http://nobody.invalid/")],
    "reloading": [CHANGE, (one, page) => one.tell({ move: { page, to: "reload" } })],
    "closing": [CHANGE, (one, page) => one.tell({ close: { page } })],
// The engine ends a page that never stops talking, and that is as sudden as a crash.
    "the end of its process": [`${CHANGE}.then(() => setTimeout(() => { for (;;) console.log("x".repeat(1000)); }, 0))`, () => undefined],
    // It answers nobody from then on.
    "hanging, and the address bar": [`${CHANGE}.then(() => setTimeout(() => { for (;;); }, 0))`, go(`${B}/`)],
    "hanging, and closing": [`${CHANGE}.then(() => setTimeout(() => { for (;;); }, 0))`, (one, page) => one.tell({ close: { page } })],
    // A page may save when it is told that it goes.
    "saving as it goes": [`addEventListener("pagehide", () => (localStorage.late = "l4te")), ${CHANGE}`, go(`${B}/`)],
  };
  for (const [why, [does, leave, from]] of Object.entries(ways)) {
    const sites = new Map();
    const one = await begin(sites), page = await one.open(from ? `${B}/` : `${A}/`);
    const goes = async (order, to) => {
      one.tell(order);
      await until(`${why}: ${to}`, () => one.js(page, "location.origin").then((o) => o === to, () => false));
    };
    if (from) await goes({ go: { page, url: `${A}/` } }, A);
    if (from === "forward") {
      await goes({ go: { page, url: `${B}/` } }, B);
      await goes({ move: { page, to: "back" } }, A);
    }
    // The first look at it has been, and the rest after it.
    await one.js(page, `localStorage.v = "0ld"`);
    await has(sites, A, "0ld");
    await wait(1500);
    const before = one.said.length;
    await one.js(page, does);
    await leave(one, page);
    // It is really gone, or this would show nothing.
    if (["closing", "hanging, and closing"].includes(why)) await one.heard("closed", page);
    else if (why === "the end of its process") await one.heard("crashed", page);
    else if (why === "reloading") await until("it again", () => one.said.slice(before).some((s) => s.said === "loaded"));
    else if (why !== "an address that isn't there") await until(`${why}: gone`, () => one.js(page, "location.origin").then((o) => o === B, () => false));
    const all = () => JSON.stringify(sites.get(A) ?? null);
    await until(`the app has it after ${why}, and not only ${all()}`, () => /n3w-local.*n3w-work/.test(all()) && (why !== "saving as it goes" || all().includes("l4te")), 5000);
    // And when the site is opened again it is as it was.
    if (why === "the address bar") {
      await goes({ go: { page, url: `${A}/` } }, A);
      assert.equal(await one.js(page, "localStorage.v"), "n3w-local");
    }
    await end(one);
    assert.match(all(), /n3w-local.*n3w-work/, why);
  }
});

test("an engine that ends right after a site was left has what it stored", async () => {
  for (const pause of [0, 100, 300]) {
    const sites = new Map();
    const one = await begin(sites), page = await one.open(`${A}/`);
    await one.js(page, `localStorage.v = "0ld"`);
    await has(sites, A, "0ld");
    await one.js(page, CHANGE);
    one.tell({ go: { page, url: `${B}/` } });
    await until("the other site", () => one.js(page, "location.origin").then((o) => o === B, () => false));
    await wait(pause);
    const from = Date.now();
    await end(one);
    // On Windows half of all ends take 2.8 to 3 seconds, with nothing to keep. After five the engine would end with an error.
    assert.ok(Date.now() - from < (process.platform === "win32" ? 4000 : 3000), `${Date.now() - from} ms`);
    assert.match(JSON.stringify(sites.get(A)), /n3w-local.*n3w-work/, `after ${pause} ms`);
  }
  // A page that answers nobody doesn't keep it any longer.
  const one = await begin(new Map()), page = await one.open(`${A}/`);
  await one.js(page, `setTimeout(() => { for (;;); }, 0), 1`);
  await wait(500);
  const from = Date.now();
  await end(one);
  // On Linux Chromium itself gives a process that doesn't answer two seconds more before it kills it.
  assert.ok(Date.now() - from < (process.platform === "darwin" ? 3000 : 4000), `${Date.now() - from} ms`);
});

test("a site that is read after it was left is asked for nothing: neither its server nor its worker", async () => {
  const sites = new Map();
  const one = await begin(sites), page = await one.open(`${A}/`);
  // The worker says to the server what it is asked for, and goes on for a while after the page is gone.
  await one.js(page, `navigator.serviceWorker.register("/noting.js").then(() => navigator.serviceWorker.ready).then(() => navigator.serviceWorker.controller || new Promise((done) => (navigator.serviceWorker.oncontrollerchange = done))).then(() => 1)`);
  await one.js(page, `fetch("/through").then(() => 1)`);
  assert.ok(asked.includes("site.localhost/saw-through"), "its worker isn't there");
  await one.js(page, CHANGE);
  await wait(1500);
  await one.js(page, `localStorage.v = "l4st"`);
  asked.length = 0;
  one.tell({ go: { page, url: `${B}/` } });
  await has(sites, A, "l4st");
  await wait(1000);
  assert.deepEqual(asked.filter((a) => a.startsWith("site.localhost/")), []);
  assert.equal(one.said.filter((s) => s.said === "opened").length, 1, "the app hears of our own page");
});

test("a page that takes something out of localStorage and is gone takes nothing else with it", async () => {
  const work = { name: "work", version: 1, stores: [{ name: "s", path: null, auto: false, indexes: [], rows: [[1, "l0ng ago"]] }] };
  const sites = new Map([[A, { local: [["v", "s3ssion"], ["w", "stays"]], databases: [work] }]]);
  const one = await begin(sites), page = await one.open(`${A}/`);
  assert.equal(await title(one, page), "s3ssion");
  await wait(1500);
  await one.js(page, `localStorage.removeItem("v")`);
  await until("it is gone", () => !JSON.stringify(sites.get(A)).includes("s3ssion"), 1000);
  assert.match(JSON.stringify(sites.get(A)), /l0ng ago/);
  // The same where the engine is ended from outside, and has no time for more.
  await one.stop();
  assert.match(JSON.stringify(sites.get(A)), /l0ng ago/);
  assert.doesNotMatch(JSON.stringify(sites.get(A)), /s3ssion/);
});

test("a site that never stops writing holds up nobody, and the app gets it now and then", async () => {
  const sites = new Map();
  const one = await begin(sites);
  const loud = await one.open(`${A}/`), calm = await one.open(`${B}/`);
  await one.js(loud, `(() => { let n = 0; localStorage.much = "x".repeat(5e5); setInterval(() => (localStorage.n = ++n), 1); })()`);
  await has(sites, A, "much");
  const from = one.said.length;
  let slowest = 0;
  for (const end = Date.now() + 6000; Date.now() < end; await wait(100)) {
    const t = Date.now();
    await one.js(calm, "1");
    slowest = Math.max(slowest, Date.now() - t);
  }
  const times = () => one.said.slice(from).filter((s) => s.said === "site").length;
  assert.ok(times() <= 3, `${times()} times`);
  // Where a read takes its longest, the engine rests for ten seconds after it.
  await until("what it has now", () => times() >= 1, 12_000);
  assert.ok(slowest < 1000, `${slowest} ms`);
  assert.ok(!one.said.some((s) => s.said === "crashed"));
});

test("an engine that isn't to keep what sites store says none of it", async () => {
  const one = start(proxy);
  await one.heard("ready");
  const page = await one.open(`${A}/`);
  await one.js(page, `localStorage.v = "x"`);
  await wait(1500);
  await end(one);
  assert.deepEqual(one.said.filter((s) => s.said.startsWith("site")), []);
});
