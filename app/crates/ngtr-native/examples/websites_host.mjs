// Websites through the whole app (docs/operations/security.md#websites-in-the-native-app): the window's code, the real host and
// the system's web view. A window that a page opens knows its opener, a name of the local network gets nothing, the host is
// killed and started again, the profile is still there after that, and clearing leaves nothing of it.
//   (cd desktop && npm run build) && cargo build -p ngtr-native --example websites_host
//   node crates/ngtr-native/examples/websites_host.mjs <the program>
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [program] = process.argv.slice(2);
if (!program) throw new Error("Which program?");
const desktop = path.resolve(import.meta.dirname, "../../../../desktop");

// The website, behind what plays the company's proxy: the names have no address, so each request comes here.
const came = [];
const opener = `<!doctype html><title>first</title><body style="margin: 0"><div style="position: fixed; inset: 0" onclick="window.open('http://login.example/window')">Press</div>
<script>onmessage = (e) => fetch("/heard?" + e.data + "-from-" + new URL(e.origin).hostname);</script>`;
const web = http.createServer((req, res) => {
  came.push(`${req.headers.host}${req.url} [${req.headers.cookie ?? ""}]`);
  // The program goes on once the page has heard from its window.
  if (req.url.startsWith("/heard")) fs.writeFileSync(at("signed-in"), "");
  const html = (s, more = {}) => res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store", ...more }).end(s);
  if (req.url === "/first") return html(opener, { "Set-Cookie": "kept=yes; Max-Age=9999" });
  if (req.url === "/window") return html(`<!doctype html><title>window</title><script>opener.postMessage("signed-in", "*"); setTimeout(() => close(), 1000);</script>`);
  html("<!doctype html><title>page</title>");
});
web.on("connect", (req, s) => {
  s.on("error", () => undefined);
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  web.emit("connection", s);
});
const port = await new Promise((done) => web.listen(0, "127.0.0.1", () => done(web.address().port)));

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-websites-"));
const at = (name) => path.join(folder, name);
for (const f of ["home", "data", "project"]) fs.mkdirSync(at(f));
fs.writeFileSync(at("project/index.html"), "<title>mine</title>");
// The real host, beside a stand-in for the bundled web app, which the browser asks nothing.
for (const f of fs.readdirSync(path.join(desktop, "dist"))) if (/^app-host.*js$/.test(f)) fs.cpSync(path.join(desktop, "dist", f), at(`dist/${f}`));
fs.cpSync(path.join(desktop, "build/agent-host"), at("build/agent-host"), { recursive: true });
fs.mkdirSync(at("build/web"), { recursive: true });
fs.writeFileSync(at("build/web/server.js"), `require("node:http").createServer((_req, res) => res.end("{}")).listen(Number(process.env.PORT), "127.0.0.1");`);
fs.writeFileSync(at("package.json"), `{ "type": "commonjs" }`);
fs.writeFileSync(at("dist/package.json"), `{ "type": "module" }`);
// It ends at once, as in a crash, when the file is there.
fs.writeFileSync(at("host.mjs"), `import fs from "node:fs";
setInterval(() => fs.existsSync(${JSON.stringify(at("stop"))}) && process.kill(process.pid, "SIGKILL"), 100).unref();
await import(${JSON.stringify(pathToFileURL(at("dist/app-host.js")).href)});`);

const child = spawn(program, [process.execPath, at("host.mjs"), at("data"), at("project"), at("stop"), `127.0.0.1:${port}`], {
  env: { ...process.env, HOME: at("home"), ...(process.platform === "win32" ? { USERPROFILE: at("home") } : {}), NEURALGTR_NATIVE_WEBSITES: "on" },
  stdio: ["ignore", "pipe", "inherit"],
});
let said = "";
child.stdout.on("data", (d) => (said += d));
const late = setTimeout(() => child.kill(), 115_000);
const code = await new Promise((done) => child.on("close", done));
clearTimeout(late);
fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });

const got = (start, cookie) => came.some((c) => c.startsWith(start) && c.endsWith(cookie === undefined ? "" : `[${cookie}]`));
const faults = [
  code !== 0 && `It ended with ${code}.`,
  came.some((c) => c.startsWith("intranet")) && "A name of the local network was passed on.",
  !got("site.example/first", "") && "The website wasn't opened, or a cookie was there before.",
  !got("login.example/window") && "The page opened no window.",
  !got("site.example/heard?signed-in-from-login.example") && "The window doesn't know the page that opened it.",
  !got("site.example/again", "kept=yes") && "After the host started again the website didn't load, or its cookie was gone.",
  !got("site.example/after", "") && "After clearing the website didn't load, or its cookie was still there.",
].filter(Boolean);
if (faults.length || process.env.NGTR_TRIAL_TELL) console.log(`${said.slice(0, 12_000)}\n${came.join("\n")}`);
if (faults.length) {
  console.error(faults.join("\n"));
  process.exit(1);
}
console.log("Websites work through the whole app, also after its host was killed and after clearing.");
process.exit(0);
