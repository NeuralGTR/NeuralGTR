// Whether websites still load after the app's host started again (docs/operations/security.md#websites-in-the-native-app): it
// has a new proxy then, with a new port and password, and the web view has to take it for the profile that it had before.
//   cargo build -p ngtr-app --example websites_again && node crates/ngtr-app/examples/websites_again.mjs <the program>
import { spawn } from "node:child_process";
import http from "node:http";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [program] = process.argv.slice(2);
if (!program) throw new Error("Which program?");
// Node runs the host's TypeScript as it is, once `./x.js` is read as `./x.ts`.
registerHooks({ resolve: (name, from, next) => next(/^\.\.?\/.*\.js$/.test(name) && from.parentURL?.endsWith(".ts") ? name.replace(/js$/, "ts") : name, from) });
const { startWebProxy } = await import(pathToFileURL(path.resolve(import.meta.dirname, "../../../../desktop/src/app-host/web-proxy.ts")).href);

/** One for each start of the host, and what came to the website through it. */
const came = [];
const ways = [];
for (const n of [0, 1, 2]) {
  came[n] = 0;
  const web = http.createServer((_req, res) => (came[n]++, res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end("<!doctype html><title>here</title>")));
  web.on("connect", (_req, s) => {
    s.on("error", () => undefined);
    s.write("HTTP/1.1 200 OK\r\n\r\n");
    web.emit("connection", s);
  });
  const port = await new Promise((done) => web.listen(0, "127.0.0.1", () => done(web.address().port)));
  ways.push(await startWebProxy({ lookup: async () => ["93.184.215.14"], upstream: () => new URL(`http://127.0.0.1:${port}`) }));
}

const child = spawn(program, [], { stdio: ["pipe", "pipe", "inherit"] });
let said = "";
child.stdout.on("data", (d) => {
  said += d;
  // The host is gone, and its proxy with it.
  for (const [, n] of String(d).matchAll(/^(\d) (?:here|late)$/gm)) void ways[n].close();
});
child.stdin.end(ways.map((w) => `${w.host} ${w.port} ${w.user} ${w.password}\n`).join(""));
const late = setTimeout(() => child.kill(), 90_000);
const code = await new Promise((done) => child.on("close", done));
clearTimeout(late);

const lost = ways.flatMap((_, n) => (new RegExp(`^${n} here$`, "m").test(said) && came[n] ? [] : [n]));
console.log(`Requests through each host's proxy: ${came.join(", ")}.`);
if (lost.length || code !== 0) {
  console.log(said.slice(0, 8000));
  console.error(`No website with the host's start number ${lost.join(", ")} (code ${code}).`);
  process.exit(1);
}
console.log("Websites load again after the host started again.");
process.exit(0);
