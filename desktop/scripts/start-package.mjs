// Starts a packaged app the way a user's computer does and fails unless its first page shows, and then a made-up chat
// (docs/product/desktop.md#builds). It uses a data folder of its own, never the user's, and takes it away at the end.
//   node scripts/start-package.mjs <program> [words before its options...]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { evaluate, until, wait } from "./app-page.mjs";

const [program, ...words] = process.argv.slice(2);
if (!program) throw new Error("Which program?");
const chatWords = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../web/src/messages/en/chat.json"), "utf8"));
const question = chatWords.welcomeDialog.whereShouldYourChats;
const TITLE = "Made-up chat about gardens";

const data = mkdtempSync(path.join(os.tmpdir(), "neuralgtr-start-"));
// Nobody uses this copy, so it mustn't be counted (docs/product/analytics.md#app-installs).
writeFileSync(path.join(data, "install-count.json"), JSON.stringify({ last: null, off: true, used: false }));
// A Mac app outside Applications asks to be moved there first.
writeFileSync(path.join(data, "stay-outside-applications"), "");

const port = await new Promise((r) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => r(port));
  });
});
// Without what this script was started with, as from the system's menu.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NODE|npm_|NEURALGTR_)/i.test(k)));
const windows = process.platform === "win32";
const app = spawn(program, [...words, `--user-data-dir=${data}`, `--remote-debugging-port=${port}`, "--lang=en-US"], { env, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
let said = "";
for (const s of [app.stdout, app.stderr]) s.on("data", (d) => (said += d));
let ended = null;
app.on("error", (e) => (ended = e.message));
app.on("exit", (code, signal) => (ended ??= `it ended with ${code ?? signal}`));

async function stop() {
  if (path.basename(program) === "flatpak") spawnSync("flatpak", ["kill", words.at(-1)]);
  if (windows) spawnSync("taskkill", ["/F", "/T", "/PID", String(app.pid)]);
  else {
    for (const signal of ["SIGTERM", "SIGKILL"]) {
      try {
        process.kill(-app.pid, signal);
      } catch {
        break; // It has ended.
      }
      await wait(3000);
    }
  }
}

let last = "";
/** The page's words once `wanted` is among them. */
const shows = (wanted) =>
  until(
    `The page with "${wanted}"`,
    async () => {
      if (ended) throw new Error(`The app is gone: ${ended}.`);
      last = await evaluate(port, "document.body.innerText").catch((e) => `(${e.message})`);
      return last.includes(wanted);
    },
    () => `It shows: ${last.slice(0, 1500)}`,
  );

try {
  const begun = Date.now();
  await shows(question);
  console.log(`Its first page shows after ${((Date.now() - begun) / 1000).toFixed(0)} s.`);
  if (!existsSync(path.join(data, "data"))) throw new Error(`It doesn't keep its data in ${data}.`);
  const at = 1_760_000_000_000;
  const chat = { id: "c1", title: TITLE, createdAt: at, updatedAt: at, messages: [{ id: "m1", role: "user", content: "When do I water them?" }] };
  await evaluate(port, `localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify([chat]))}); setTimeout(() => location.reload(), 0)`);
  await shows(TITLE);
  console.log("It shows a chat that is kept.");
} catch (e) {
  console.error(`${e.message}\n== What it said\n${said.slice(-6000)}`);
  process.exitCode = 1;
} finally {
  await stop();
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
