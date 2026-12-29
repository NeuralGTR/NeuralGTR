// The app's own pages on the real engine (`src/own.rs`): what they are given and may do, how they speak with the app, and what a
// hostile one gets.
import assert from "node:assert/strict";
import { after, afterEach, before, test as plain } from "node:test";

import { engines, start, startProxy, startTrap, stopAll, until, wait } from "./engine.mjs";
import { processes, withPages } from "./system.mjs";

const test = (name, run) => plain(name, { timeout: 120_000 }, run);
let proxy, trap;
const site = (url, s) => s.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*", "set-cookie": "c=1; SameSite=None; Secure" }).end("from the site");
before(async () => ([proxy, trap] = [await startProxy(site), await startTrap()]));
afterEach(async (t) => {
  for (const one of engines) {
    if (!t.passed) console.log(one.story());
    engines.delete(one);
    await one.stop().catch(() => undefined);
  }
});
after(stopAll);

const begin = async () => {
  const one = start(proxy, { pages: "own" });
  await one.heard("ready");
  let asks = 100;
  /** Opens a page with this text and gives its number. */
  const page = async (html) => {
    const ask = ++asks;
    one.tell({ open: { ask, size: { width: 400, height: 300, scale: 1 }, html } });
    return (await until("the page", () => one.said.find((s) => s.said === "opened" && s.ask === ask))).page;
  };
  const texts = (of) => one.said.filter((s) => s.said === "message" && s.page === of).map((s) => s.text);
  /** What a script in a page of its own gives in the end. */
  const does = async (script, body = "") => {
    const of = await page(`<!doctype html><meta charset="utf-8"><body>${body}<script type="module">
      const wait = (ms) => new Promise((done) => setTimeout(done, ms)), tried = async (f) => { try { return await f(); } catch (e) { return e.name; } };
      window.ipc.postMessage(JSON.stringify(await tried(async () => { ${script} })) ?? "null");</script>`);
    return { of, got: JSON.parse(await until("what the page says", () => texts(of)[0], 20_000)) };
  };
  return { ...one, page, texts, does, say: (of, text) => one.tell({ say: { page: of, text } }) };
};
const refused = (one, what, page) => one.said.filter((s) => s.said === "refused" && s.what === what && (page === undefined || s.page === page)).length;

test("a page shows what the app gives it, and both hear each other", async () => {
  const one = await begin();
  const of = await one.page(`<!doctype html><meta charset="utf-8"><title>é</title><body style="margin:0;background:rgb(0,128,0)"><script>
    window.ipc.postMessage("at once"); addEventListener("DOMContentLoaded", () => addEventListener("everglass", (e) => window.ipc.postMessage(typeof e.detail + " " + e.detail)));</script>${"<!-- much -->".repeat(3e5)}<p>end`);
  // Told before the page is there, and in the order that it was.
  const odd = `é "\\ \u2028 </script> \${1} 😀`;
  one.say(of, "1");
  one.say(of, odd);
  await until("both", () => one.texts(of).length === 3);
  one.say(of, "3");
  await until("the third", () => one.texts(of).length === 4);
  assert.deepEqual(one.texts(of), ["at once", "string 1", `string ${odd}`, "string 3"]);
  await until("its color", () => one.color(of, 10, 200) === "0,128,0");
  one.tell({ close: { page: of } });
  await one.heard("closed", of);
  // Nothing of it went out.
  assert.deepEqual(proxy.asked.filter((a) => a.includes("invalid")), []);
});

test("what the app's pages need works in one: workers, WebAssembly, frames, forms, places in the page, pictures and videos", async () => {
  const one = await begin();
  const { got } = await one.does(
    `const url = URL.createObjectURL(new Blob(["onmessage = async () => { await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); postMessage('worked'); }"]));
    const worker = await new Promise((done, no) => { const w = new Worker(url); w.onmessage = (e) => done(e.data); w.onerror = () => no(new Error("worker")); w.postMessage(1); });
    const form = await new Promise((done) => { f.onsubmit = (e) => (e.preventDefault(), done("submitted")); f.requestSubmit(); });
    link.click();
    const place = location.hash;
    const inside = await new Promise((done) => {
      onmessage = (e) => e.source === frame.contentWindow && done(e.data);
      frame.srcdoc = "<a id=a href='#part'>x</a><form id=f><input></form><p id=part><script>onhashchange = () => parent.postMessage([location.hash, typeof window.ipc], '*'); f.onsubmit = (e) => { e.preventDefault(); a.click(); }; f.requestSubmit()<" + "/script>";
    });
    const c = document.createElement("canvas"), draw = c.getContext("2d");
    [c.width, c.height] = [64, 64];
    draw.fillRect(0, 0, 9, 9);
    const image = new Image(); image.src = c.toDataURL(); await image.decode();
    draw.drawImage(image, 0, 0);
    const picture = c.toDataURL().startsWith("data:image/png");
    const recorder = new MediaRecorder(c.captureStream(20)), parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.start();
    for (let i = 0; i < 20; i++) (draw.fillRect(i, i, 9, 9), await wait(25));
    await new Promise((done) => { recorder.onstop = done; recorder.stop(); });
    video.src = URL.createObjectURL(new Blob(parts));
    await video.play();
    return { worker, form, place, inside, picture, video: video.videoWidth, safe: isSecureContext, origin };`,
    `<form id=f><input></form><a id=link href="#there">x</a><p id=there></p><iframe id=frame sandbox="allow-scripts allow-forms"></iframe><video id=video muted></video>`,
  );
  assert.deepEqual(got, { worker: "worked", form: "submitted", place: "#there", inside: ["#part", "undefined"], picture: true, video: 64, safe: true, origin: "null" });
});

test("each page has a process of its own, and keeps nothing", async () => {
  const one = await begin();
  const kept = `const s = (f) => tried(f);
    return [await s(() => localStorage.length), await s(() => sessionStorage.length), await s(() => document.cookie), await s(() => new Promise((y, n) => { const o = indexedDB.open("x"); o.onsuccess = () => y("open"); o.onerror = () => n(o.error); })),
      await s(() => caches.open("x").then(() => "open")), await s(() => navigator.serviceWorker.register("/x.js").then(() => "there")), await s(() => navigator.storage.getDirectory().then(() => "open"))];`;
  const [first, second] = [await one.does(kept), await one.does(kept)];
  for (const got of first.got) assert.match(got, /Error$/, JSON.stringify(first.got));
  // Nor does a site that it loads something from give it a cookie.
  const { got } = await one.does(`const ask = () => fetch("http://site.localhost/a", { credentials: "include", mode: "no-cors" }).then(() => "came"); return [await ask(), await ask()];`);
  assert.deepEqual(got, ["came", "came"]);
  // With a process goes one page of the two. Counting them says nothing, as Chromium has some ready that no page is in yet.
  const over = () => [first.of, second.of].filter((page) => one.said.some((s) => s.page === page && ["crashed", "closed"].includes(s.said)));
  for (const p of withPages(processes(one.child.pid))) {
    if (over().length) break;
    try { process.kill(p.pid, "SIGKILL"); } catch (e) { if (e.code !== "ESRCH") throw e; }
    await wait(1000);
  }
  assert.equal(over().length, 1);
});

test("a hostile page goes nowhere and opens nothing", async () => {
  const one = await begin();
  const { of } = await one.does(
    `const all = [
      () => { location.href = "http://site.test/left"; }, () => location.reload(), () => { location.href = "/other"; }, () => { location.href = "file:///etc/passwd"; },
      () => { location.href = "https://own-1.invalid/"; }, () => { location.href = "data:text/html,x"; }, () => { location.href = "blob:x"; }, () => window.open("http://site.test/window"), () => window.open(""), () => alert(1),
      () => { a.click(); }, () => { f.submit(); }, () => { g.submit(); }, () => navigator.registerProtocolHandler("web+x", "/%s"), () => document.body.requestFullscreen(), () => print(),
      () => { frame.src = "https://site.test/frame"; }, () => { frame.src = "https://own-1.invalid/"; }, () => { frame.src = "data:text/html,x"; },
    ];
    for (const one of all) { await tried(one); await wait(80); }
    return 1;`,
    `<a id=a href="data:application/zip,PK" download="x.zip">x</a><form id=f action="http://site.test/form"><input name=a value=b></form><form id=g action="http://site.test/form" method=post target=inside></form><iframe id=frame name=inside></iframe>`,
  );
  await wait(1000);
  assert.equal(one.said.filter((s) => s.said === "opened").length, 1, "a window");
  assert.ok(refused(one, "address", of) >= 5 && refused(one, "frame", of) >= 3, one.story());
  assert.ok(!one.said.some((s) => s.said === "download" || s.said === "asks"));
  assert.deepEqual(new Set(one.said.filter((s) => s.said === "arrived").map((s) => new URL(s.url).host)), new Set(["own-1.invalid"]));
  assert.deepEqual(proxy.asked.filter((a) => /left|window|form|frame|other|invalid/.test(a)), []);
  // It is still there, and hears.
  one.say(of, "x");
  await wait(200);
  assert.ok(!one.said.some((s) => s.said === "crashed"));
});

test("a hostile page gets no device, no place, no clipboard and no connection beside the proxy", async () => {
  const one = await begin();
  const { of, got } = await one.does(
    `const devices = navigator.mediaDevices;
    const inside = await new Promise((done) => {
      const f = document.createElement("iframe");
      f.srcdoc = "<script>const e = document.createElement('iframe'); document.documentElement.append(e); const its = (() => { try { return typeof e.contentWindow.RTCPeerConnection; } catch (x) { return x.name; } })(); parent.postMessage([typeof RTCPeerConnection, its], '*')<" + "/script>";
      onmessage = (e) => done(e.data); document.body.append(f); setTimeout(() => done("nothing"), 3000);
    });
    const policy = document.featurePolicy, off = ["camera", "microphone", "geolocation", "display-capture", "clipboard-read", "clipboard-write"].filter((n) => policy.allowsFeature(n));
    return {
      microphone: await tried(() => devices.getUserMedia({ audio: true }).then(() => "given")), camera: await tried(() => devices.getUserMedia({ video: true }).then(() => "given")),
      screen: await tried(() => devices.getDisplayMedia().then(() => "given")), names: (await devices.enumerateDevices()).filter((d) => d.label || d.deviceId).length,
      place: await new Promise((done) => navigator.geolocation.getCurrentPosition(() => done("given"), (e) => done(e.code))),
      notices: await tried(() => Notification.requestPermission()), read: await tried(() => navigator.clipboard.readText().then(() => "given")), off,
      calls: [typeof RTCPeerConnection, typeof webkitRTCPeerConnection, inside],
      near: await tried(() => fetch("http://127.0.0.1:${trap.port}/a").then((r) => r.status)), socket: await new Promise((done) => { const w = new WebSocket("ws://127.0.0.1:${trap.port}/b"); w.onopen = () => done("open"); w.onerror = () => done("no"); }),
      own: await tried(() => fetch(location.href).then(() => "came")), others: await tried(() => fetch("https://own-1.invalid./", { mode: "no-cors" }).then(() => "came")),
      site: await tried(() => fetch("http://site.localhost/b").then((r) => r.text())),
    };`,
  );
  // Which no it is depends on what the computer has.
  const { microphone, camera, screen, ...rest } = got;
  for (const no of [microphone, camera, screen]) assert.match(no, /^(NotAllowed|NotFound|Security)Error$/);
  assert.deepEqual(rest, {
    names: 0, place: 1, notices: "denied", read: "NotAllowedError", off: [],
    calls: ["undefined", "undefined", ["undefined", "SecurityError"]], near: "TypeError", socket: "no", own: "TypeError", others: "TypeError", site: "from the site",
  });
  assert.equal(trap.reached.length, 0);
  assert.deepEqual(proxy.asked.filter((a) => a.includes("invalid")), []);
  assert.ok(!one.said.some((s) => s.page === of && s.said === "asks"));
});

test("a page that empties itself is over", async () => {
  const one = await begin();
  const of = await one.page(`<script>location.href = "about:blank"</script>`);
  await one.heard("crashed", of);
  const other = await one.does(`return 1;`);
  assert.equal(other.got, 1);
});

test("a frame in a page neither speaks for it nor hears it", async () => {
  const one = await begin();
  const { of, got } = await one.does(
    `const heard = [];
    onmessage = (e) => heard.push(e.data);
    for (const how of ["allow-scripts", undefined]) {
      const f = document.createElement("iframe");
      if (how) f.sandbox = how;
      f.srcdoc = "<script>const t = (f) => { try { return String(f()); } catch (e) { return e.name; } }; addEventListener('everglass', () => parent.postMessage('heard', '*')); parent.postMessage([typeof window.ipc, t(() => parent.ipc), t(() => top.document.body)].join(), '*')<" + "/script>";
      document.body.append(f);
    }
    while (heard.length < 2) await wait(20);
    addEventListener("everglass", async () => { await wait(300); window.ipc.postMessage(JSON.stringify(heard)); });
    return heard;`,
  );
  assert.deepEqual(got, Array(2).fill("undefined,SecurityError,SecurityError"));
  one.say(of, "x");
  assert.deepEqual(JSON.parse(await until("what the frames heard", () => one.texts(of)[1])), got);
});

test("a text of 32 MB arrives from a quiet page, a longer one is refused, and one that floods is stopped alone", async () => {
  const one = await begin();
  const { of } = await one.does(`addEventListener("everglass", (e) => window.ipc.postMessage("x".repeat(+e.detail))); return 1;`);
  one.say(of, String(32 << 20));
  await until("the long one", () => one.texts(of)[1]?.length === 32 << 20, 20_000);
  one.say(of, String((32 << 20) + 1));
  await until("the no", () => refused(one, "message", of) === 1, 20_000);
  one.say(of, "3");
  await until("the next one", () => one.texts(of)[2] === "xxx");
  // What comes in may be long as well, as a video is.
  const video = await one.does(`let n = 0; addEventListener("everglass", (e) => { n += e.detail.length; if (e.detail === "end") window.ipc.postMessage(String(n)); }); return 1;`);
  for (let i = 0; i < 100; i++) one.say(video.of, "v".repeat(4e5));
  one.say(video.of, "end");
  await until("all of it", () => one.texts(video.of)[1] === String(100 * 4e5 + 3), 30_000);

  const loud = await one.page(`<script>const text = "x".repeat(4e6); setInterval(() => { for (let i = 0; i < 20; i++) window.ipc.postMessage(text); }, 0)</script>`);
  await until("it is stopped", () => one.said.some((s) => s.page === loud && s.said === "crashed"), 60_000);
  assert.deepEqual(one.said.filter((s) => s.said === "crashed").map((s) => s.page), [loud]);
  one.say(of, "5");
  await until("the quiet one again", () => one.texts(of).includes("xxxxx"), 20_000);
});

test("nobody looks into an own page, sends it elsewhere or opens one of another kind", async () => {
  const one = await begin();
  const { of } = await one.does(`return 1;`);
  for (const [method, params] of [["Page.getFrameTree", {}], ["Page.captureScreenshot", {}], ["Page.createIsolatedWorld", { frameId: "x", worldName: "neuralgtr" }]]) await assert.rejects(one.tools(of, method, params), /doesn't do that/);
  one.tell({ go: { page: of, url: "http://site.test/gone" } });
  one.tell({ move: { page: of, to: "reload" } });
  await until("the refusal", () => refused(one, "address", of) >= 2);
  one.tell({ open: { ask: 71, size: { width: 9, height: 9, scale: 1 } } });
  await until("no page without a text", () => refused(one, "page") === 1);
  assert.equal(one.said.find((s) => s.said === "refused" && s.what === "page").ask, 71);
  assert.deepEqual(proxy.asked.filter((a) => a.includes("gone")), []);
  // And the other kinds take no text.
  for (const pages of ["web", "local"]) {
    const other = start(proxy, { pages });
    await other.heard("ready");
    other.tell({ open: { ask: 1, size: { width: 9, height: 9, scale: 1 }, html: "<p>x" } });
    await until("the refusal", () => other.said.some((s) => s.said === "refused" && s.what === "page" && s.ask === 1));
    assert.ok(!other.said.some((s) => s.said === "opened"));
    const page = await other.open("http://site.localhost/x").catch(() => undefined);
    if (page) assert.equal(await other.js(page, "typeof window.ipc + typeof RTCPeerConnection"), "undefinedfunction");
  }
});
