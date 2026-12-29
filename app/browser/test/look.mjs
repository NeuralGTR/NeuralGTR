// What becomes of pages that do nothing wrong: `node --test test/ordinary.test.mjs`, after `node scripts/build.mjs`. The engine stops
// pages that never stop saying things (../src/crowd.rs), and nobody may lose what they typed because another page is one.
import { readFileSync } from "node:fs";

import { start, startProxy, stopAll, until, wait } from "./engine.mjs";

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
  "/loud": `<title>loud</title><body><script>setInterval(() => document.body.replaceChildren(...${frames(40)}), 1000)</script>`,
  // Four hundred at once, each with something in it, as many again in a window of its own.
  "/many": `<title>many</title><body>${"<iframe src=/one width=60 height=40></iframe>".repeat(400)}`,
  "/one": "<body><h3>One</h3><img src=/picture width=40><script>document.title = 'one'</script>",
  "/flood/some-frames": `<body><script>let n = 0; setInterval(() => { for (; n < performance.now() * 0.3; n++) { const [f] = ${frames(1)}; document.body.append(f); setTimeout(() => f.remove(), 100); } }, 10)</script>`,
  // It never has as many as an honest page may open with.
  "/flood/windows": `<body><script>let n = 0; setInterval(() => { for (let i = 0; i < 20; i++) { const [f] = ${frames(1)}; document.body.append(f); if (++n > 250) document.querySelector("iframe").remove(); } }, 10)</script>`,
  "/flood/short-titles": flood("document.title = ++n % 10"),
  "/flood/frames": `<body><script>setInterval(() => { for (let i = 0; i < 20; i++) { const [f] = ${frames(1)}; document.body.append(f); setTimeout(() => f.remove(), 200); } }, 10)</script>`,
  "/new": `<title>new</title><body><script>setInterval(() => document.body.replaceChildren(...${frames(40)}), 2000)</script>`,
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

const proxy = await startProxy(site);


for (const what of ["/new", "/loud", "/loud", "/many", "/flood/short-titles", "/flood/titles", "/flood/lines", "/flood/icons", "/flood/frames", "/flood/some-frames"]) {
  const e = start(proxy);
  await e.heard("ready");
  const still = await e.open(at("/still")), page = await e.open();
  const from = e.errors().length, took = [];
  e.tell({ go: { page, url: at(what) } });
  for (const end = Date.now() + 20_000; Date.now() < end; await wait(100)) {
    const asked = Date.now();
    await e.js(still, "1").catch(() => 0);
    took.push(Date.now() - asked);
  }
  took.sort((a, b) => a - b);
  console.log(`DATA ${what} answers ${took[took.length >> 1]} ${took.at(-1)} looks ` + e.errors().slice(from).split("\n").filter((l) => /^(LOOK|WOULD)/.test(l)).map((l) => l.replace("LOOK ", "").replace(/ /g, ",")).join(" "));
  e.kill();
}
stopAll();
process.exit(0);
