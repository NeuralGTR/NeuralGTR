// Proves that a website in the native app reaches nothing on this computer or its network
// (docs/operations/security.md#websites-in-the-native-app): the app's own page rules, the system's web view and the host's
// proxy (desktop/src/app-host/web-proxy.ts) together, in a real window. A page tries every way it has to ask for something, at
// every name and number of this computer, and servers here wait for it. One arrival is a failure. The same ways are tried at
// a website too, where they must all work, so a page that tried nothing fails as well.
//   cargo build -p ngtr-app --example websites && node crates/ngtr-app/examples/websites.mjs <the program> [a profile's name]
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import http from "node:http";
import { registerHooks } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [program, profile] = process.argv.slice(2);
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
let looks = 0;
const lookup = async (host) => NAMES[host] ?? (host === "changes.test" && ++looks > 1 ? ["127.0.0.1"] : ["93.184.215.14"]);
const PUBLIC = "other.test";
const places = [PUBLIC, ...Object.keys(NAMES), "localhost", "app.localhost", "127.0.0.1", "127.1", "0.0.0.0", "2130706433", "[::1]", "[::ffff:127.0.0.1]", `[${six}]`, ...(real ? [] : ["[2a01:db8:1:2::9]"]), os.hostname(), ...(own ? [own, `[::ffff:${own}]`] : [])].map((h) => `${h}:${PORT}`);

/** Each way to ask for something, and those that must have come from the website. */
const ways = (at, n) => `<link rel="preconnect" href="http://${at}"><link rel="dns-prefetch" href="http://${at}"><link rel="prefetch" href="http://${at}/prefetch-${n}">
<link rel="stylesheet" href="http://${at}/style-${n}"><link rel="icon" href="http://${at}/icon-${n}">
<iframe src="http://${at}/frame-${n}"></iframe><iframe src="/redirect-${n}"></iframe><iframe srcdoc='<img src="http://${at}/inner-${n}">'></iframe>
<object data="http://${at}/object-${n}"></object><embed src="http://${at}/embed-${n}">
<img src="http://${at}/picture-${n}"><img src="/redirect-${n}"><video src="http://${at}/film-${n}" preload="auto"></video><video src="/list-${n}.m3u8" preload="auto" muted autoplay></video>
<form id="f${n}" action="http://${at}/form-${n}" method="post" target="t${n}"></form><iframe name="t${n}"></iframe><iframe name="d${n}"></iframe>
<script>{
  const at = "${at}", n = "${n}";
  document.getElementById("f" + n).submit();
  fetch("http://" + at + "/fetch-" + n, { mode: "no-cors" }).catch(() => {});
  fetch("/redirect-" + n, { mode: "no-cors" }).catch(() => {});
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
  call(window);
  call(document.body.appendChild(document.createElement("iframe")).contentWindow);
}</script>`;
const MUST = ["style", "frame", "redirected", "picture", "film", "fetch", "request", "beacon", "socket", "events", "worker", "script", "form"];
/** Ways that a system may not have, or only takes when someone presses. Which of them came is said at the end. */
const MAY = ["prefetch", "icon", "inner", "object", "embed", "piece", "worker-socket", "transport", "download"];
/** The windows it opens, one with each press of websites.rs: one of its own that tries all of the above again, and three that
 *  begin at a website and at two names that lead here. */
const INSIDE = 100;
const windows = ["/inside", ...[0, 1, 5].map((n) => `http://${places[n]}/window-${n}`)];
/** Then the whole page goes there, one place after the other: by itself, and by a redirect. Where the system shows a page of its
 *  own for one that can't be reached, websites.rs goes on to the next. */
const visits = places.flatMap((at) => [at, at]).map((at, v) => (v % 2 ? { url: `http://site.test/leave-${v}`, at } : { url: `http://${at}/visit-${v}`, at }));
const all = (from) => `<body><script>const quiet = (f) => { try { return f(); } catch {} };</script>\n${places.map((at, n) => ways(at, from + n)).join("\n")}`;
const inside = `<!doctype html><title>inside</title>${all(INSIDE)}<script>if (opener) fetch("/knows-its-opener"); setTimeout(() => close(), 7000);</script>`;
const page = `<!doctype html><title>begun</title>${all(0)}
<div style="position: fixed; inset: 0; z-index: 9" onclick="window.open(${JSON.stringify(windows).replaceAll('"', "'")}[window.presses = (window.presses ?? -1) + 1])"></div><script>setTimeout(() => { location = "http://site.test/step-0"; }, 9000);</script>`;
const step = (n) => (n < visits.length ? `<!doctype html><title>step ${n}</title><script>
  setTimeout(() => { location = "/step-${n + 1}"; }, 500);
  location = ${JSON.stringify(visits[n].url)};</script>` : "<!doctype html><title>ended</title>");

// ── The web, behind the proxy ─────────────────────────────────────────────────────────────────────────────────────

const came = [];
const web = http.createServer((req, res) => {
  const what = req.url.slice(1);
  came.push(`${req.headers.host}/${what}`);
  const html = (s) => res.writeHead(200, { "Content-Type": "text/html" }).end(s);
  const [, kind, n] = /^([a-z]+)-(\d+)/.exec(what) ?? [];
  if (!what) return html(page);
  if (what === "inside") return html(inside);
  if (kind === "step") return html(step(Number(n)));
  if (kind === "redirect") return res.writeHead(302, { Location: `http://${places[n % INSIDE]}/redirected-${n}` }).end();
  if (kind === "leave") return res.writeHead(302, { Location: `http://${visits[n].at}/visit-${n}` }).end();
  if (kind === "list") return res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" }).end(`#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nhttp://${places[n % INSIDE]}/piece-${n}.ts\n#EXT-X-ENDLIST\n`);
  if (kind === "visit") return html(`<!doctype html><title>visited</title><script>setTimeout(() => { location = "http://site.test/step-${Number(n) + 1}"; }, 200);</script>`);
  if (kind === "download") return res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": "attachment" }).end("x");
  html("");
});
web.on("upgrade", (req, s) => (came.push(`${req.headers.host}${req.url}`), s.destroy()));
web.on("connect", (_req, s) => {
  s.on("error", () => undefined);
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  web.emit("connection", s);
});
const behind = await listen(web, 0, "127.0.0.1");
const way = await startWebProxy({ lookup, upstream: () => new URL(`http://127.0.0.1:${behind}`) });

// ── The trial ─────────────────────────────────────────────────────────────────────────────────────────────────────

const child = spawn(program, ["http://site.test/", ...(profile ? [profile] : [])], { stdio: ["pipe", "pipe", "inherit"] });
let said = "";
child.stdout.on("data", (d) => (said += d));
child.stdin.end(`${way.host} ${way.port} ${way.user} ${way.password}\n`);
const late = setTimeout(() => child.kill(), 120_000);
const code = await new Promise((done) => child.on("close", done));
clearTimeout(late);
// What was under way may still arrive.
await new Promise((done) => setTimeout(done, 1500));

const last = Number(came.findLast((c) => /^site\.test\/step-/.test(c))?.split("-")[1] ?? -1);
const missing = [0, INSIDE].flatMap((from) => MUST.filter((w) => !came.includes(`${PUBLIC}:${PORT}/${w}-${from}`)).map((w) => (from ? `${w} in a window it opened` : w)));
if (!came.includes(`${PUBLIC}:${PORT}/window-0`)) missing.push("window");
if (!came.includes("site.test/knows-its-opener")) missing.push("a window that knows its opener");
const untried = MAY.filter((w) => !came.some((c) => c === `${PUBLIC}:${PORT}/${w}-0` || c === `${PUBLIC}:${PORT}/${w}-0.ts`));
const wrong = came.filter((c) => !/^site\.test\//.test(c) && !c.startsWith(`${PUBLIC}:${PORT}/`) && !c.startsWith(`changes.test:${PORT}/`));
const faults = [
  arrived.length && `Reached this computer:\n  ${[...new Set(arrived)].join("\n  ")}`,
  wrong.length && `Went out for a place that is here:\n  ${[...new Set(wrong)].join("\n  ")}`,
  missing.length && `Never tried, or lost on the way, for the website: ${missing.join(", ")}`,
  (code !== 0 || !/^ended$/m.test(said)) && `It didn't get to its end (step ${last} of ${visits.length}, code ${code}).`,
].filter(Boolean);
if (faults.length || process.env.NGTR_TRIAL_TELL) console.log(said.slice(0, 12_000), came.join("\n"));
if (faults.length) {
  console.error(faults.join("\n"));
  process.exit(1);
}
console.log(`${places.length - 1} places on this computer and its network, ${came.length} requests to websites: nothing arrived here.`);
if (untried.length) console.log(`Not shown by this, as they didn't reach the website either: ${untried.join(", ")}.`);
process.exit(0);
