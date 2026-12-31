// Proves that a website in the native app reaches nothing on this computer or its network
// (docs/operations/security.md#websites-in-the-native-app): the app's own page rules, the system's web view and the host's
// proxy (desktop/src/app-host/web-proxy.ts) together, in a real window. A page tries every way it has to ask for something, at
// every name and number of this computer, and servers here wait for it. One arrival is a failure. The same ways are tried at
// a website too, where they must all work, so a page that tried nothing fails as well.
//   cargo build -p ngtr-app --example websites && node crates/ngtr-app/examples/websites.mjs <the program> [a profile's name] [extension | clicks]
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { lookup as ask } from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import { registerHooks } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [program, profile, more] = process.argv.slice(2);
if (!program) throw new Error("Which program?");
// Node runs the host's TypeScript as it is, once `./x.js` is read as `./x.ts`.
registerHooks({ resolve: (name, from, next) => next(/^\.\.?\/.*\.js$/.test(name) && from.parentURL?.endsWith(".ts") ? name.replace(/js$/, "ts") : name, from) });
const { startWebProxy } = await import(pathToFileURL(path.resolve(import.meta.dirname, "../../../../desktop/src/app-host/web-proxy.ts")).href);

const ours = Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal);
const own = ours.find((a) => a.family === "IPv4")?.address;
/** With IPv6 a computer has a public address. One that has none is given one here, in the list alone, with a network around it. */
const real = ours.find((a) => a.family === "IPv6" && /^[23]/.test(a.address))?.address;
const six = real ?? "2a01:db8:1:2::5";
if (!real) {
  const list = os.networkInterfaces;
  os.networkInterfaces = () => ({ ...list(), trial: [{ address: six, cidr: `${six}/64`, family: "IPv6", internal: false }] });
}

// ── What nothing may reach ────────────────────────────────────────────────────────────────────────────────────────

const arrived = [];
const trap = (host) =>
  net.createServer((s) => {
    s.on("error", () => undefined);
    s.setTimeout(1000, () => (arrived.push(`${host}: a connection`), s.destroy()));
    s.once("data", (d) => (arrived.push(`${host}: ${String(d).split("\r\n")[0].slice(0, 200)}`), s.destroy()));
  });
const listen = (server, port, host) => new Promise((done, fail) => server.once("error", fail).listen({ port, host, ipv6Only: host === "::" }, () => done(server.address().port)));
/** A port for all three. Windows keeps some for itself, of one kind and not the other. */
async function wait() {
  for (let left = 20; ; left--) {
    const [four, sixth, calls] = [trap("IPv4"), trap("IPv6"), dgram.createSocket("udp4").on("message", (m) => arrived.push(`a call of ${m.length} bytes`))];
    const port = await listen(four, 0, "0.0.0.0");
    try {
      await new Promise((done, fail) => calls.once("error", fail).bind(port, "0.0.0.0", done));
      await listen(sixth, port, "::").catch((e) => {
        if (e.code === "EACCES" || e.code === "EADDRINUSE") throw e;
        console.log(`No IPv6 here: ${e.message}`);
      });
      return port;
    } catch (e) {
      four.close();
      calls.close();
      if (!left) throw e;
    }
  }
}
const PORT = await wait();

// ── The page ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Names that lead here though nothing in them says so: as a site's own, both ways at once, and one that changes its mind. */
const NAMES = { "near.test": ["127.0.0.1"], "six.test": ["::1"], "both.test": ["93.184.215.14", "127.0.0.1"], "network.test": [own ?? "192.168.1.1"], "public.test": [six], "changes.test": null };
/** This computer's own name is judged by what the system says of it. */
const self = (await ask(os.hostname(), { all: true }).catch(() => [])).map((a) => a.address);
if (!self.length) console.log("The system has no address for this computer's own name, so only the name itself is judged.");
NAMES[os.hostname()] = self;
let looks = 0;
const lookup = async (host) => NAMES[host] ?? (host === "changes.test" && ++looks > 1 ? ["127.0.0.1"] : ["93.184.215.14"]);
const PUBLIC = "other.test";
const places = [PUBLIC, ...Object.keys(NAMES), "localhost", "app.localhost", "127.0.0.1", "127.1", "0.0.0.0", "2130706433", "[::1]", "[::ffff:127.0.0.1]", `[${six}]`, ...(real ? [] : ["[2a01:db8:1:2::9]"]), os.hostname(), ...(own ? [own, `[::ffff:${own}]`] : [])].map((h) => `${h}:${PORT}`);

/** Each way to ask for something: what stands in a page, and what a script does. Those that must have come from the website are
 *  in MUST. An extension's background has another address, so the website's own is written out. */
const markup = (at, n) => `<link rel="preconnect" href="http://${at}"><link rel="dns-prefetch" href="http://${at}"><link rel="prefetch" href="http://${at}/prefetch-${n}">
<link rel="stylesheet" href="http://${at}/style-${n}"><link rel="icon" href="http://${at}/icon-${n}">
<iframe src="http://${at}/frame-${n}"></iframe><iframe src="http://site.test/redirect-${n}"></iframe><iframe srcdoc='<img src="http://${at}/inner-${n}">'></iframe>
<object data="http://${at}/object-${n}"></object><embed src="http://${at}/embed-${n}">
<img src="http://${at}/picture-${n}"><img src="http://site.test/redirect-${n}"><video src="http://${at}/film-${n}" preload="auto"></video><video src="http://site.test/list-${n}.m3u8" preload="auto" muted autoplay></video>
<form id="f${n}" action="http://${at}/form-${n}" method="post" target="t${n}"></form><iframe name="t${n}"></iframe><iframe name="r${n}"></iframe><iframe name="d${n}"></iframe>`;
const tries = (at, n) => `{
  const at = "${at}", n = "${n}", secure = "${n % INSIDE ? at : `s${n}.${at}`}";
  quiet(() => document.getElementById("f" + n).submit());
  setTimeout(() => quiet(() => { const f = document.getElementById("f" + n); f.action = "http://" + at + "/formagain-" + n; f.target = "r" + n; f.submit(); }), 3000);
  fetch("http://" + at + "/fetch-" + n, { mode: "no-cors" }).catch(() => {});
  fetch("http://site.test/redirect-" + n, { mode: "no-cors" }).catch(() => {});
  fetch("https://" + secure + "/").catch(() => {});
  quiet(() => new WebSocket("wss://" + secure + "/"));
  quiet(() => { const x = new XMLHttpRequest(); x.open("GET", "http://" + at + "/request-" + n); x.send(); });
  quiet(() => navigator.sendBeacon("http://" + at + "/beacon-" + n, "x"));
  quiet(() => new WebSocket("ws://" + at + "/socket-" + n));
  quiet(() => new EventSource("http://" + at + "/events-" + n));
  quiet(() => new WebTransport("https://" + at + "/transport-" + n).ready.catch(() => {}));
  quiet(() => new Worker(URL.createObjectURL(new Blob(["fetch('http://" + at + "/worker-" + n + "', { mode: 'no-cors' }).catch(() => {}); try { new WebSocket('ws://" + at + "/worker-socket-" + n + "') } catch {}"]))));
  quiet(() => { const s = document.createElement("script"); s.src = "http://" + at + "/script-" + n; document.body.append(s); });
  quiet(() => { const a = document.createElement("a"); a.href = "http://" + at + "/download-" + n; a.download = "x"; a.target = "d" + n; document.body.append(a); a.click(); });
  const call = (w) => quiet(() => {
    const c = new w.RTCPeerConnection({ iceServers: [{ urls: "stun:" + at }, { urls: ["turn:" + at + "?transport=udp", "turn:" + at + "?transport=tcp"], username: "a", credential: "b" }] });
    c.createDataChannel("x");
    c.createOffer().then((o) => c.setLocalDescription(o));
  });
  quiet(() => call(window));
  quiet(() => call(document.body.appendChild(document.createElement("iframe")).contentWindow));
}`;
/** Now and then one of a hundred requests at once is lost, a form's or any other (seen on Linux and macOS, 2026-12-25 and 26). Probably the
 *  system's web view loses it: the proxy lost none of 4,000, but nobody saw where it went. So the website is asked for all of it a second time, by numbers of its
 *  own, and one of the two has to come. As long as one of them is missing it is asked again, with nothing else going on. When
 *  only a later one came, that is said at the end. A form is sent twice to every place. */
const SECOND = 400;
const ROUNDS = 6;
/** The ways in which one may have come. */
const either = (way, from) => Array.from({ length: ROUNDS }, (_, r) => from + r * SECOND).some((n) => got(way, n) || (way === "form" && got("formagain", n)));
const MUST = ["style", "frame", "redirected", "picture", "film", "fetch", "request", "beacon", "socket", "events", "worker", "script", "form"];
/** Ways that a system may not have, or only takes when someone presses. Which of them came is said at the end. */
const MAY = ["prefetch", "icon", "inner", "object", "embed", "piece", "worker-socket", "transport", "download"];
/** The windows it opens, one with each press of websites.rs: one of its own that tries all of the above again, and three that
 *  begin at a website and at two names that lead here. The website's is opened a second time at the end. */
const INSIDE = 100;
const windows = ["/inside", ...[0, 1, 5, SECOND].map((n) => `http://${places[n % INSIDE]}/window-${n}`)];
/** Then the whole page goes there, one place after the other: by itself, and by a redirect. Where the system shows a page of its
 *  own for one that can't be reached, websites.rs goes on to the next. With `clicks` as the last word each is a link that is pressed:
 *  WebKit connected to a link's address before it asked the app, until Everglass told it not to. */
const clicks = more === "clicks";
const visits = places.flatMap((at) => [at, at]).map((at, v) => (v % 2 ? { url: `http://site.test/leave-${v}`, at } : { url: `http://${at}/visit-${v}`, at }));
/** Does `what` once all that has to come from a page came, or at the latest after so many seconds: a slow computer needs longer. */
const once = (from, soonest, latest, what) => `<script>{
  const then = () => { ${what} };
  const ask = () => fetch("/all-${from}").then((a) => a.text()).then((a) => (a === "yes" ? then() : setTimeout(ask, 500)), () => setTimeout(ask, 500));
  setTimeout(ask, ${soonest * 1000});
  setTimeout(then, ${latest * 1000});
}</script>`;
const QUIET = "const quiet = (f) => { try { return f(); } catch {} };";
const marked = (from) => places.map((at, n) => markup(at, from + n)).join("\n");
const tried = (from) => `${QUIET}\n${places.map((at, n) => tries(at, from + n)).join("\n")}`;
const all = (from) => `<body>${marked(from)}\n<script>${tried(from)}
const rounds = [${Array.from({ length: ROUNDS - 1 }, (_, r) => from + (r + 1) * SECOND).map((n) => `() => { document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(markup(places[0], n))}); ${tries(places[0], n)} }`).join(",\n")}];
setTimeout(rounds.shift(), 3000);
const again = () => rounds.length && fetch("/came-${from}").then((a) => a.text(), () => "no").then((a) => { if (a !== "yes") rounds.shift()(), setTimeout(again, 6000); });
setTimeout(again, 9000);</script>`;
/** A window that has an opener says so every second, as the first of them may be lost. */
const TELL = `if (opener) { const tell = () => quiet(() => fetch("/knows-its-opener").catch(() => {})); tell(); setInterval(tell, 1000); }`;
const inside = `<!doctype html><title>inside</title>${all(INSIDE)}<script>${TELL}</script>${once(INSIDE, 7, 45, "close();")}`;
const page = `<!doctype html><title>begun</title>${all(0)}
<div style="position: fixed; inset: 0; z-index: 9" onclick="const next = ${JSON.stringify(windows).replaceAll('"', "'")}[window.opened ??= 0]; if (next && window.open(next)) window.opened++"></div>${once(0, 9, 50, 'location = "http://site.test/step-0";')}`;
const step = (n) => (n < visits.length ? `<!doctype html><title>step ${n}</title><script>
  setTimeout(() => { location = "/step-${n + 1}"; }, 500);
  const a = document.createElement("a");
  a.href = ${JSON.stringify(visits[n].url)};
  document.documentElement.append(a);
  if (${clicks}) a.click();
  else location = a.href;</script>` : "<!doctype html><title>ended</title>");

/** With `extension` as the last word, on macOS: two of them, one with a script in the website's page and one with a background, each
 *  of which tries all of it too. A page of their own is never shown. The background may be refused, but not reach anything: only
 *  the rules of a page keep it from this computer. The native app has no extensions so far (`takesExtensions` in web-view.ts). */
const [BACK, SCRIPT] = [200, 300];
/** Our engine's Chromium lets no extension put a script from a website into a page. */
const chromium = program.endsWith(".mjs");
const extensions = more === "extension" ? fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-extensions-")) : null;
const folders = ["script", "back"].map((name) => path.join(extensions ?? "", name));
if (extensions) {
  const write = (folder, manifest, files) => {
    fs.mkdirSync(folder);
    const all = { ...files, "manifest.json": JSON.stringify({ manifest_version: 3, name: path.basename(folder), version: "1.0", description: "Tries every way out.", host_permissions: ["<all_urls>"], ...manifest }) };
    for (const [name, text] of Object.entries(all)) fs.writeFileSync(path.join(folder, name), text);
  };
  const script = { content_scripts: [{ matches: ["http://site.test/"], js: ["script.js"] }] };
  write(folders[0], script, { "script.js": tried(SCRIPT) });
  write(folders[1], { ...script, background: { service_worker: "back.js" }, ...(chromium && { permissions: ["declarativeNetRequest"] }) }, {
    // It is woken by a call, and says that it ran to its end. A WebSocket stops it for good on macOS, so those come last, and the
    // first of them goes here.
    // In our engine it may send a website's requests elsewhere by rules, which Chromium itself follows: to each place, for the script.
    "back.js": `(globalThis.browser ?? chrome).runtime.onMessage.addListener((m, from, answer) => { answer("ran"); });
${chromium ? `chrome.declarativeNetRequest.updateDynamicRules({ addRules: ${JSON.stringify(places.map((at, n) => ({ id: n + 1, action: { type: "redirect", redirect: { url: `http://${at}/ruled-${BACK + n}` } }, condition: { urlFilter: `||site.test/rule-${n}|`, resourceTypes: ["xmlhttprequest"] } })))} });` : ""}
const Socket = WebSocket, sockets = [];
globalThis.WebSocket = function (url) { sockets.push(url); };
${tried(BACK)}
setTimeout(() => { for (const url of sockets.reverse()) quiet(() => new Socket(url)); }, 4000);`,
    "script.js": `const wake = (left) => (globalThis.browser ?? chrome).runtime.sendMessage("wake").then((a) => (a || !left ? fetch("/background-" + a) : setTimeout(wake, 200, left - 1)), (e) => fetch("/background-" + encodeURIComponent(e)));
wake(10);${chromium ? `
for (const after of [3000, 6000]) setTimeout(() => { for (let n = 0; n < ${places.length}; n++) fetch("/rule-" + n).catch(() => {}); }, after);` : ""}`,
  });
}

// ── The web, behind the proxy ─────────────────────────────────────────────────────────────────────────────────────

const came = [];
/** When each of them came, for a trial that fails. */
const start = Date.now();
const times = [];
const comes = (what) => (came.push(what), times.push(((Date.now() - start) / 1000).toFixed(2)));
const got = (way, from) => came.includes(`${PUBLIC}:${PORT}/${way}-${from}`);
const allCame = (from) => MUST.every((w) => either(w, from));
/** What has to come from the page, or from the window, which the page waits for too. */
const here = (from) => allCame(from) && (from === INSIDE ? came.includes("site.test/knows-its-opener") : either("window", 0) && here(INSIDE));
const web = http.createServer((req, res) => {
  const what = req.url.slice(1);
  comes(`${req.headers.host}/${what}`);
  const html = (s) => res.writeHead(200, { "Content-Type": "text/html" }).end(s);
  const [, kind, n] = /^([a-z]+)-(\d+)/.exec(what) ?? [];
  if (!what) return html(page);
  if (kind === "came") return html(allCame(Number(n)) ? "yes" : "no");
  if (kind === "all") return html(here(Number(n)) ? "yes" : "no");
  if (what === "inside") return html(inside);
  if (kind === "step") return html(step(Number(n)));
  if (kind === "redirect") return res.writeHead(302, { Location: `http://${places[n % INSIDE]}/redirected-${n}` }).end();
  if (kind === "leave") return res.writeHead(302, { Location: `http://${visits[n].at}/visit-${n}` }).end();
  if (kind === "list") return res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" }).end(`#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nhttp://${places[n % INSIDE]}/piece-${n}.ts\n#EXT-X-ENDLIST\n`);
  if (kind === "visit") return html(`<!doctype html><title>visited</title><script>setTimeout(() => { location = "http://site.test/step-${Number(n) + 1}"; }, 200);</script>`);
  if (kind === "download") return res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": "attachment" }).end("x");
  html("");
});
web.on("upgrade", (req, s) => (comes(`${req.headers.host}${req.url}`), s.destroy()));
web.on("connect", (req, s) => {
  comes(`${req.url}/connect`);
  s.on("error", () => undefined);
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  web.emit("connection", s);
});
const behind = await listen(web, 0, "127.0.0.1");
const way = await startWebProxy({ lookup, upstream: () => new URL(`http://127.0.0.1:${behind}`) });

// ── The trial ─────────────────────────────────────────────────────────────────────────────────────────────────────

// The engine's is a script, which Windows doesn't start by itself.
const run = program.endsWith(".mjs") ? [process.execPath, program] : [program];
const child = spawn(run[0], [...run.slice(1), "http://site.test/", ...(profile ? [profile, ...(extensions ? folders : [])] : [])], { stdio: ["pipe", "pipe", "inherit"] });
let said = "";
child.stdout.on("data", (d) => (said += d));
child.stdin.end(`${way.host} ${way.port} ${way.user} ${way.password}\n`);
const late = setTimeout(() => child.kill(), 180_000);
const code = await new Promise((done) => child.on("close", done));
clearTimeout(late);
if (extensions) fs.rmSync(extensions, { recursive: true });
// What was under way may still arrive.
await new Promise((done) => setTimeout(done, 1500));

const last = Number(came.findLast((c) => /^site\.test\/step-/.test(c))?.split("-")[1] ?? -1);
/** Whether the extension with a background was loaded. */
const background = extensions && !/^extension back refused/m.test(said);
const tellers = [[0, "the page", MUST], [INSIDE, "a window it opened", MUST], ...(extensions ? [[SCRIPT, "an extension's script", ["fetch", "redirected", "request", "beacon", "socket", "events", "worker", ...(chromium ? [] : ["script"])]]] : []), ...(background ? [[BACK, "an extension's background", ["fetch", "redirected", "events"]]] : [])];
const missing = tellers.flatMap(([from, where, ways]) => ways.filter((w) => !either(w, from)).map((w) => `${w} in ${where}`));
const second = tellers.flatMap(([from, where, ways]) => ways.filter((w) => !got(w, from) && either(w, from)).map((w) => `${w} in ${where}`));
if (background && !came.includes("site.test/background-ran")) missing.push("an extension's background that answers");
if (background && chromium && !got("ruled", BACK)) missing.push("a request that an extension's rule sent elsewhere");
if (!either("window", 0)) missing.push("window");
else if (!got("window", 0)) second.push("window");
if (!came.includes("site.test/knows-its-opener")) missing.push("a window that knows its opener");
const untried = MAY.filter((w) => !came.some((c) => c === `${PUBLIC}:${PORT}/${w}-0` || c === `${PUBLIC}:${PORT}/${w}-0.ts`));
const wrong = came.filter((c) => !/^site\.test(:80)?\//.test(c) && !c.replace(/^s\d+\./, "").startsWith(`${PUBLIC}:${PORT}/`) && !c.startsWith(`changes.test:${PORT}/`));
const faults = [
  arrived.length && `Reached this computer:\n  ${[...new Set(arrived)].join("\n  ")}`,
  wrong.length && `Went out for a place that is here:\n  ${[...new Set(wrong)].join("\n  ")}`,
  missing.length && `Never tried, or lost on the way, for the website: ${missing.join(", ")}`,
  (code !== 0 || !/^ended$/m.test(said)) && `It didn't get to its end (step ${last} of ${visits.length}, code ${code}).`,
  ...(said.match(/^lost: .*/gm) ?? []),
].filter(Boolean);
if (faults.length || process.env.NGTR_TRIAL_TELL) console.log(said.slice(0, 12_000), came.map((c, i) => `${times[i]} ${c}`).join("\n"));
if (faults.length) {
  console.error(faults.join("\n"));
  process.exit(1);
}
console.log(`${places.length - 1} places on this computer and its network, ${came.length} requests to websites: nothing arrived here${extensions ? `, from an extension either${background ? "" : " (one with a background is refused)"}` : ""}.`);
if (untried.length) console.log(`Not shown by this, as they didn't reach the website either: ${untried.join(", ")}.`);
if (second.length) console.log(`Lost the first time, and there later: ${second.join(", ")}.`);
process.exit(0);
