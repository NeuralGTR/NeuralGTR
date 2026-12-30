#!/usr/bin/env node
// Plays the program that crates/ngtr-app/examples/websites.mjs starts, so the same proof that a website reaches nothing on this
// computer or its network runs against the engine: `node ../crates/ngtr-app/examples/websites.mjs "$PWD/test/proof.mjs"`.
import { once } from "node:events";
import path from "node:path";
import readline from "node:readline";

import { start, until, wait } from "./engine.mjs";

// After the address: a profile's name, which says nothing here, and folders of extensions.
const [first, , ...extensions] = process.argv.slice(2);
const [line] = await once(readline.createInterface(process.stdin), "line");
const [host, port, user, password] = line.split(" ");
// In our Flatpak, by its own Node: the engine that was set up outside, started as the app does it (`outside` in ngtr-system).
const ENGINES = {
  flatpak: () => ({
    at: "/opt/neuralgtr-desktop-browser/ngtr-browser/ngtr-engine-starter",
    inside: ["/usr/bin/env", ...["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"].filter((n) => process.env[n]).map((n) => `${n}=${process.env[n]}`), "/usr/bin/flatpak-spawn", "--host", "--watch-bus"],
  }),
};
const which = process.env.NGTR_PROOF_ENGINE;
if (which && !Object.hasOwn(ENGINES, which)) throw new Error(`No engine is called ${which}.`);
// What websites store is kept, as that reads and opens more.
const e = start({ address: `${host}:${port}`, user, password }, { sites: new Map(), extensions, ...(which && ENGINES[which]()) });
await e.heard("ready");
for (const { n, why, what } of e.said.filter((s) => s.said === "extension-refused")) console.log(`extension ${path.basename(extensions[n])} refused: ${why} ${what}`);
const page = await e.open();
const go = (url) => e.tell({ go: { page, url } });

/** The page opens a window each time somebody presses it, five in all. It has much to do at first, and Chromium passes over a press on a
 *  page that nobody has seen yet, so it is pressed as a person would: again when nothing opened, and never while the last press is under way. */
async function presses() {
  const opened = () => e.said.filter((s) => s.said === "opened" && s.by === page).length;
  await wait(2000);
  for (let n = opened(); n < 5 && last === first; n = opened()) {
    await e.press(page, 5, 5).catch(() => undefined);
    await until("a window", () => opened() > n, 1500).catch(() => undefined);
    await wait(300);
  }
}

let stuck, last;
let read = 0;
go(first);
for (let done = false, begun = false; !done; await wait(20)) {
  for (; read < e.said.length; read++) {
    const { page: of, said, url, text } = e.said[read];
    // A page that says nothing any more would be a riddle: what ended it is said, and nothing is waited for.
    if (said === "crashed" || /^This page was stopped/.test(text)) {
      console.log(`lost: the engine's page ${of} at ${last}: ${text ?? "its process ended"}`);
      if (said === "crashed") process.exit(3);
    }
    if (of !== page || !(said === "arrived" || (said === "unreachable" && url !== last))) continue;
    last = url;
    console.log("at", url);
    if (url === first && !begun) {
      begun = true;
      void presses();
    }
    // A try to leave that was refused stays where it is, so the next step is taken for it.
    clearTimeout(stuck);
    const n = /(?:visit|leave|step)-(\d+)/.exec(url)?.[1];
    if (n) stuck = setTimeout(() => go(`http://site.test/step-${Number(n) + 1}`), url.includes("step-") ? 1500 : 500);
    if (url.includes("step-")) done = (await e.run(page, "document.title").catch(() => "")) === "ended";
  }
}
clearTimeout(stuck);
console.log("ended");
e.tell("quit");
await until("the end", () => Promise.race([e.ended.then(() => true), wait(100)]), 8000).catch(() => e.kill());
process.exit(0);
