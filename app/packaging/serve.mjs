// The update feed that CI's packages are built for, on this computer (try.mjs update, use.mjs).
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";

export const PORT = 47391;

/** Serves a folder of packages as the update feed. `state.spoil`: with one byte changed; `state.until`: it answers only once that is there. */
export function serve(folder, state = {}) {
  const latest = execFileSync(process.execPath, [path.join(import.meta.dirname, "release.mjs"), folder, `http://127.0.0.1:${PORT}`, "0"]);
  const server = http.createServer((req, res) => {
    if (req.url === "/latest.json") return void Promise.resolve(state.until).then(() => res.end(latest));
    const file = path.join(folder, path.basename(decodeURIComponent(req.url)));
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": statSync(file).size });
    let first = state.spoil;
    createReadStream(file)
      .on("data", (d) => {
        if (first) d[0] ^= 1;
        first = false;
        res.write(d);
      })
      .on("end", () => res.end());
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}
