// The update feed that CI's packages are built for, on this computer (try.mjs update, use.mjs).
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";

/** Another one when something else has it, for programs built with that address. */
export const PORT = Number(process.env.NGTR_TRY_PORT || 47391);

/** The signed answer for a folder of packages. NGTR_TRY_FROM=0.7.0 has it in the words that version knows. */
export const answer = (folder, env = process.env) => execFileSync(process.execPath, [path.join(import.meta.dirname, "release.mjs"), folder, `http://127.0.0.1:${PORT}`, "0", ...(env.NGTR_TRY_FROM === "0.7.0" ? ["before"] : [])], { env });

/**
 * Serves a folder of packages as the update feed. `state.spoil`: with one byte changed; `state.until`: it answers only once that
 * is there; `state.answer`: what it answers instead.
 */
export function serve(folder, state = {}) {
  const latest = answer(folder);
  const server = http.createServer((req, res) => {
    if (req.url === "/latest.json") return void Promise.resolve(state.until).then(() => res.end(state.answer ?? latest));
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
