#!/usr/bin/env node
// Plays the program that crates/ngtr-app/examples/websites.mjs starts, so the same proof that a website reaches nothing on this
// computer or its network runs against the engine: `node ../crates/ngtr-app/examples/websites.mjs "$PWD/test/proof.mjs"`.
import { once } from "node:events";
import readline from "node:readline";

import { start, until, wait } from "./engine.mjs";

const first = process.argv[2];
const [line] = await once(readline.createInterface(process.stdin), "line");
const [host, port, user, password] = line.split(" ");
const e = start({ address: `${host}:${port}`, user, password });
await e.heard("ready");
const page = await e.open();
await e.tools(page, "Page.enable");
const go = (url) => void e.tools(page, "Page.navigate", { url }).catch(() => undefined);

let stuck;
let read = 0;
go(first);
for (let done = false, begun = false; !done; await wait(20)) {
  for (; read < e.events.length; read++) {
    const m = e.events[read];
    if (m.page !== page || m.method !== "Page.frameNavigated" || m.params.frame.parentId) continue;
    const url = m.params.frame.unreachableUrl ?? m.params.frame.url;
    console.log("at", url);
    if (url === first && !begun) {
      begun = true;
      // The page opens its window when somebody presses it.
      for (let n = 0; n < 4; n++) setTimeout(() => void e.press(page, 5, 5).catch(() => undefined), 2000 + n * 700);
    }
    // A try to leave that was refused stays where it is, so the next step is taken for it.
    clearTimeout(stuck);
    const n = /(?:visit|leave|step)-(\d+)/.exec(url)?.[1];
    if (n) stuck = setTimeout(() => go(`http://site.test/step-${Number(n) + 1}`), url.includes("step-") ? 1500 : 500);
    if (url.includes("step-")) done = (await e.js(page, "document.title").catch(() => "")) === "ended";
  }
}
clearTimeout(stuck);
console.log("ended");
e.tell("quit");
await until("the end", () => Promise.race([e.ended.then(() => true), wait(100)]), 8000).catch(() => e.child.kill());
process.exit(0);
