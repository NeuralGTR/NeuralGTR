import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
const electron = createRequire(import.meta.url)("electron");
const ps = (c) => execFileSync("powershell.exe", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const asked = [];
const server = http.createServer((q, s) => {
  if (q.url.endsWith(".pac")) return s.writeHead(200, { "content-type": "application/x-ns-proxy-autoconfig" }).end('function FindProxyForURL(u, h) { return "DIRECT"; }');
  if (q.url.includes("/page")) return s.writeHead(200, { "content-type": "text/html" }).end("<title>x</title>");
  if (!q.url.includes("/site")) return s.writeHead(404).end();
  asked.push({ url: q.url, account: !!q.headers.authorization });
  s.writeHead(401, { "www-authenticate": ["Negotiate", "NTLM"], "content-type": "text/html" }).end("no");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const key = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const names = ["http://intranet/site", "http://www.site.example/site", "http://wiki.corp/site", "http://10.1.2.3/site"];
const run = (...a) => new Promise((r) => { const c = spawn(electron, a, { stdio: "inherit" }); c.on("exit", r); });
async function look(what, words = [], how = "") {
  asked.length = 0;
  process.env.PROBE = JSON.stringify({ proxy: `http://127.0.0.1:${port}`, addresses: names, main: "dist/main.js" });
  await run("--user-data-dir=" + process.env.RUNNER_TEMP + "\\look" + Math.random(), ...words, how === "whole" ? "scripts/look-whole.mjs" : how === "static" ? "scripts/look-static.mjs" : how ? "scripts/look-early.mjs" : "scripts/sign-in-probe.mjs");
  for (const n of names) {
    const its = asked.filter((a) => a.url.startsWith(n));
    console.log(`${what} | ${n} | zone ${ps(`[System.Security.Policy.Zone]::CreateFromUrl('${n}').SecurityZone`)} | ${its.length} requests, ${its.filter((a) => a.account).length} with an account`);
  }
}
await look("as it comes");
ps(`Set-ItemProperty '${key}' ProxyEnable 1; Set-ItemProperty '${key}' ProxyServer '127.0.0.1:${port}'; Set-ItemProperty '${key}' ProxyOverride 'www.site.example;<local>'`);
await look("a proxy with exceptions");
ps(`Set-ItemProperty '${key}' ProxyEnable 0; Set-ItemProperty '${key}' AutoConfigURL 'http://127.0.0.1:${port}/p.pac'`);
await look("a script that says direct");
ps(`Remove-ItemProperty '${key}' AutoConfigURL`);
server.close(); server.closeAllConnections();
