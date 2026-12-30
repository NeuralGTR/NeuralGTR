// What becomes of pages that do nothing wrong: `node --test test/ordinary.test.mjs`, after `node scripts/build.mjs`. The engine stops
// pages that never stop saying things (../src/crowd.rs), and nobody may lose what they typed because another page is one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, before, test } from "node:test";

import { engines, start, startProxy, stopAll, until, wait } from "./engine.mjs";

const { h264 } = JSON.parse(readFileSync(new URL("../chromium.json", import.meta.url), "utf8")).archives[`${process.platform}-${process.arch}`];
const FILM = readFileSync(new URL("green.mp4", import.meta.url));
const frames = (n) => `Array.from({ length: ${n} }, () => { const f = document.createElement("iframe"); f.src = "/empty"; return f; })`;
const flood = (what) => `<link rel=icon id=icon><script>let n = 0; const f = () => { for (const end = performance.now() + 40; performance.now() < end; ) ${what}; setTimeout(f, 0); }; setTimeout(f, 100)</script>`;
const PAGES = {
  "/still": "<title>still</title><h1>Nothing happens here</h1>",
  // Where Chromium has no H.264 it is a film that the page draws itself.
  "/film": h264
    ? `<title>film</title><video id=v src=/green.mp4 muted loop autoplay></video>`
    : `<title>film</title><video id=v muted autoplay></video><canvas id=c width=320 height=180></canvas><script>const x = c.getContext("2d"); let n = 0;
       const draw = () => { x.fillStyle = "hsl(" + ++n + " 90% 50%)"; x.fillRect(0, 0, 320, 180); requestAnimationFrame(draw); }; draw(); v.srcObject = c.captureStream(30);</script>`,
  // Goes down by itself, and gets twenty more, each with a picture, whenever the end is near.
  "/more": `<title>more</title><body><script>let all = 0, busy; const more = async () => { if (busy) return; busy = true; const part = await (await fetch("/part")).json();
    for (const p of part) { const d = document.createElement("article"); d.style.height = "120px"; d.innerHTML = "<h2></h2><img src='/picture?" + ++all + "'>"; d.firstChild.textContent = p + all; document.body.append(d); } busy = false; };
    more(); setInterval(() => { scrollBy(0, 150); if (scrollY + innerHeight > document.body.scrollHeight - 600) more(); }, 100)</script>`,
  "/form": `<title>form</title><form><input id=name><textarea id=text rows=5></textarea></form>`,
  // It opens with 40 frames, says "whole" once each of them has loaded, and only then begins to put new ones in their place.
  "/loud": `<title>loud</title><body><script>const more = () => { const all = ${frames(40)}; document.body.replaceChildren(...all); return all; };
    setTimeout(() => Promise.all(more().map((f) => new Promise((done) => f.onload = done))).then(() => { document.title = "whole"; setInterval(more, 1000); }), 1000)</script>`,
  // As many as a page may open with (`OPENS` in ../src/crowd.rs), each with something in it, and as many again in a window of its own.
  "/many": `<title>many</title><body>${"<iframe src=/one width=60 height=40></iframe>".repeat(300)}`,
  "/one": "<body><h3>One</h3><img src=/picture width=40><script>document.title = 'one'</script>",
  "/flood/some-frames": `<body><script>let n = 0; setInterval(() => { for (; n < performance.now() * 0.3; n++) { const [f] = ${frames(1)}; document.body.append(f); setTimeout(() => f.remove(), 100); } }, 10)</script>`,
  // It never has as many as an honest page may open with.
  "/flood/windows": `<body><script>let n = 0; setInterval(() => { for (let i = 0; i < 20; i++) { const [f] = ${frames(1)}; document.body.append(f); if (++n > 250) document.querySelector("iframe").remove(); } }, 10)</script>`,
  "/flood/titles": flood(`document.title = ++n + "y".repeat(5000)`),
  "/flood/lines": flood("console.log(++n)"),
  "/flood/icons": flood(`icon.href = "data:," + ++n + "y".repeat(5000)`),
};
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="teal"/></svg>`;
const site = (url, s) => {
  if (url.pathname === "/part") return s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array(20).fill("Number ")));
  if (url.pathname === "/picture") return s.writeHead(200, { "content-type": "image/svg+xml" }).end(PICTURE);
  if (url.pathname === "/green.mp4") return s.writeHead(200, { "content-type": "video/mp4", "content-length": FILM.length }).end(FILM);
  s.writeHead(200, { "content-type": "text/html" }).end(PAGES[url.pathname] ?? "");
};
const at = (where) => `http://site.test${where}`;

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

const stopped = (e, page, from = 0) => e.said.slice(from).filter((s) => s.page === page && (s.said === "crashed" || (s.said === "console" && /never stopped saying things/.test(s.text)))).map((s) => s.text ?? s.said);

/** Where a page that goes on replacing 40 frames was stopped although nothing else was loud: a known limit (docs/operations/security.md). */
const LIMITED = process.platform === "darwin" && process.arch === "x64";
/** Whether "/loud" had all the frames it opens with before anything stopped it. */
const opened = (e, page, from = 0) => {
  const its = e.said.slice(from).filter((s) => s.page === page);
  const whole = its.findIndex((s) => s.said === "title" && s.title === "whole");
  return whole >= 0 && stopped({ said: its.slice(0, whole) }, page).length === 0;
};
/** Waits until "/loud" has opened, with all its frames, and gives whether it was stopped after that, which may only be where that is a known limit.
 *  One that was stopped before, or whose process ended by itself, fails everywhere. What the page answered meanwhile is told then. */
async function opens(e, page, when, ms, from = 0) {
  const began = Date.now(), said = [];
  const ask = async () => {
    const [gone, after] = [stopped(e, page, from), opened(e, page, from)];
    if (LIMITED && after && gone[0]?.startsWith("This page was stopped")) return "stopped";
    assert.deepEqual(gone, [], `${when}, ${after ? "after" : "before"} it had all its frames, ${Date.now() - began} ms after it was first asked. It said: ${said.join(", ") || "nothing yet"}`);
    const asked = Date.now();
    const got = await e.js(page, "document.querySelectorAll('iframe').length").catch((no) => no.message);
    said.push(`${got} after ${Date.now() - asked} ms`);
    // Whether it was stopped meanwhile is looked at once more.
    return after && typeof got === "number" && stopped(e, page, from).length === 0 && got;
  };
  const got = await until("its frames", ask, ms).catch((no) => {
    if (no instanceof assert.AssertionError) throw no;
    throw new Error(`${when}: ${no.message}. In ${Date.now() - began} ms it said ${said.length} times: ${said.slice(-10).join(", ")}`);
  });
  if (got !== "stopped") assert.equal(got, 40, when);
  return got === "stopped";
}
/** One load has to bring back a page that was stopped. */
async function comesBack(e, page, when) {
  await until("its end", () => e.said.some((s) => s.page === page && s.said === "crashed"), 20_000);
  const from = e.said.length;
  e.tell({ go: { page, url: at("/loud") } });
  await until("the page again", () => e.said.slice(from).some((s) => s.page === page && s.said === "loaded"), 60_000);
  await opens(e, page, `${when}, loaded again`, 30_000, from);
}

test("a page that says much and is alone is never stopped while it opens, and comes back if it is later", { timeout: 240_000 }, async (t) => {
  const e = start(proxy);
  await e.heard("ready");
  // A start is the most work.
  for (let i = 1; i < 5; i++) {
    const page = await e.open(at("/loud"), undefined, 60_000);
    await wait(3000);
    if (await opens(e, page, `the ${i}. time`, 60_000)) {
      t.diagnostic(`the ${i}. time it was stopped after it had opened`);
      await comesBack(e, page, `the ${i}. time`);
    }
    e.tell({ close: { page } });
  }
  // On a slow computer it can be stopped when it goes on like that (docs/operations/security.md). One load has to bring it back then.
  const page = await e.open(at("/loud"), undefined, 60_000);
  await wait(30_000);
  const gone = stopped(e, page).length > 0;
  assert.ok(opened(e, page), `in half a minute it never had all its frames${gone ? " before it was stopped" : ""}`);
  t.diagnostic(`after half a minute it ${gone ? "was stopped" : "stayed"}`);
  if (gone) await comesBack(e, page, "after half a minute");
  e.child.stdin.end();
  await e.ended;
});

test("a page that opens with hundreds of frames is never stopped as long as no other is loud", { timeout: 480_000 }, async (t) => {
  const e = start(proxy);
  await e.heard("ready");
  const still = await e.open(at("/still"));
  const from = Date.now();
  const page = await e.open(at("/many"), undefined, 90_000);
  const whole = (of) => e.js(of, "document.title === 'many' && Array.from(frames).filter((f) => f.document.title === 'one').length === 300").catch(() => false);
  // A page that was stopped would never have them all, so that is asked first.
  const opens = async (of, name, most, began = Date.now()) => {
    await until(`all frames of the ${name}`, async () => (assert.deepEqual(stopped(e, of), [], name), whole(of)), most);
    return Date.now() - began;
  };
  const first = await opens(page, "page", 60_000, from);
  // A window that it opens has as many more, and the user opens the page again while that one is still at it.
  await e.js(page, "document.body.prepend(Object.assign(document.createElement('div'), { style: 'position:fixed;inset:0;z-index:9', onclick: () => window.open('/many') })), 1");
  await e.press(page, 50, 50);
  const { page: window } = await until("its window", () => e.said.find((s) => s.said === "opened" && s.by === page), 20_000);
  e.tell({ go: { page, url: at("/many") } });
  // Twice the work at once, and nobody else is there to wait for it: 79 seconds on a Mac with Intel. A slow computer has the time it took itself.
  const both = [await opens(window, "window", 120_000 + 4 * first), await opens(page, "page again", 120_000 + 4 * first)];
  t.diagnostic(`${first} ms for the page, then ${both.join(" and ")} ms for its window and for it again`);
  for (const [name, of] of Object.entries({ page, window, still })) assert.deepEqual(stopped(e, of), [], name);
  e.child.stdin.end();
  await e.ended;
});

test("a flood with few frames in each of many windows doesn't hold up another page", { timeout: 240_000 }, async (t) => {
  const e = start(proxy);
  await e.heard("ready");
  const still = await e.open(at("/still"));
  const first = await e.open(at("/still"));
  // The windows first, while there is a page to press.
  await e.js(first, "document.body.insertAdjacentHTML('beforeend', '<p style=position:fixed;inset:0>'), onclick = () => window.open('/still'), 1");
  const windows = () => e.said.filter((s) => s.said === "opened" && s.by === first).map((s) => s.page);
  for (let i = 0; i < 6; i++) {
    await e.press(first, 50, 50);
    await until("its window", () => windows().length > i, 20_000);
  }
  const all = [first, ...windows()];
  await until("the windows' pages", async () => (await Promise.all(all.map((page) => e.js(page, "document.title").catch(() => "")))).every((title) => title === "still"), 30_000);
  // They send themselves there, as a page would: nobody went elsewhere with them.
  for (const page of all) void e.js(page, "setTimeout(() => location = '/flood/windows', 200), 1").catch(() => 0);
  const took = [];
  for (const end = Date.now() + 30_000; Date.now() < end; await wait(100)) {
    const asked = Date.now();
    assert.equal(await e.js(still, "document.title"), "still");
    took.push(Date.now() - asked);
  }
  took.sort((a, b) => a - b);
  // They share one process, which makes hardly more than an engine takes, so they may go on as long as the others can too.
  const [usual, slowest] = [took[took.length >> 1], took.at(-1)];
  t.diagnostic(`of ${all.length} windows ${all.filter((page) => stopped(e, page).length).length} were stopped, ${usual} ms for another page's answer and ${slowest} ms for one`);
  assert.ok(usual < 500 && slowest < 10_000, `${usual} and ${slowest} ms`);
  assert.deepEqual(stopped(e, still), []);
  e.child.stdin.end();
  await e.ended;
});

test("ordinary pages beside others that flood are never stopped, and lose nothing", { timeout: 480_000 }, async (t) => {
  const e = start(proxy);
  await e.heard("ready");
  const [still, film, more, form] = [await e.open(at("/still")), await e.open(at("/film")), await e.open(at("/more")), await e.open(at("/form"))];
  // Only the page itself has this, on no disk and in no address.
  const typed = "Dear Ada, this is half of what I wanted to";
  await e.js(form, "text.focus(), 1");
  await e.tools(form, "Input.insertText", { text: typed });
  await e.js(film, "v.play().catch(() => 0), 1");
  const how = async () => ({ film: await e.js(film, "v.currentTime"), more: await e.js(more, "all") });
  await until("the film and the list", async () => ((h) => h.film > 0 && h.more > 0)(await how()));
  // Each kind by itself: eight that are too much only together, and one that is too much alone.
  for (const [what, many] of [["some-frames", 8], ["titles", 1], ["lines", 1], ["icons", 1], ["titles", 4]]) {
    const before = await how();
    const loud = [];
    for (let i = 0; i < many; i++) loud.push(await e.open());
    for (const page of loud) e.tell({ go: { page, url: at(`/flood/${what}`) } });
    await wait(20_000);
    for (const page of loud) e.tell({ close: { page } });
    // It has to answer again before it is asked how the others are.
    await until(`the engine after ${what}`, () => e.js(still, "1").catch(() => 0), 60_000);
    const gone = loud.filter((page) => stopped(e, page).length).length;
    for (const [name, page] of Object.entries({ still, film, more, form })) assert.deepEqual(stopped(e, page), [], `${name}, beside ${many} with ${what}, of which ${gone} were stopped`);
    assert.equal(await e.js(form, "text.value"), typed, what);
    assert.equal(await e.js(still, "document.querySelector('h1').textContent"), "Nothing happens here", what);
    const after = await until(`the film and the list after ${what}`, async () => ((h) => h.film !== before.film && h.more > before.more && h)(await how()));
    t.diagnostic(`${many} with ${what}, ${gone} stopped: the list went from ${before.more} to ${after.more}`);
  }
  // And somebody can go on writing.
  await e.tools(form, "Input.insertText", { text: " say." });
  assert.equal(await e.js(form, "text.value"), `${typed} say.`);
  e.child.stdin.end();
  await e.ended;
});
