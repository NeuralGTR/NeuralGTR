// The app's own pages on the built engine, in the whole app: its window without a screen, its real host and a made-up provider and MCP
// server (crates/ngtr-native/tests/whole). Diagrams, a preview that a person uses, and a server's app in its frame.
//   (cd ../../desktop && npm run build && npm run web) && (cd .. && cargo build -p ngtr-native --example whole)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test as plain } from "node:test";

import { startApp } from "../../crates/ngtr-native/tests/whole/app.mjs";
import { startProvider } from "../../crates/ngtr-native/tests/whole/provider.mjs";
import { program, until } from "./engine.mjs";

const test = (name, run) => plain(name, { timeout: 120_000 }, run);
let app, provider;
const send = async (words) => {
  await app.step(`fill #message = ${words}`);
  await app.press("#send");
};
/** Waits until a color, as three numbers, is seen at a place on what is named. The app's own clock only goes on when it is told to, or has nothing to do. */
const seen = (what, x, y, color) => until(`${color} at ${x}, ${y} of ${what}`, async () => {
  await app.step("wait 0.05");
  const now = (await app.step(`/colour ${what} ${x} ${y}`).catch(() => "")).split(" ");
  return now.length === 3 && now.every((c, i) => Math.abs(c - color[i]) < 12);
}, 30_000);
const press = (what, x, y) => app.step(`click-at ${what} ${x} ${y}`);
const named = async (what) => what.exec(await app.sees(what, 40_000))[0];
const engine = () => app.processes().filter((p) => p.command.includes("ngtr-browser"));

before(async () => {
  provider = await startProvider();
  app = startApp({ env: { NGTR_ENGINE: program, NEURALGTR_BROWSER_ENGINE: "on" } });
  // The user has turned servers' apps on.
  fs.writeFileSync(path.join(app.data, "mcp-apps.json"), '{"on":true}');
  await app.step("/live");
  for (const button of ["#setup-on", "#setup-without", "#setup-on", "#route-key", "#settings.models.tabs.providers", "#add-custom"]) await app.press(button);
  await app.until("#provider-form");
  await app.do(`fill #provider-name = Made up\nfill #provider-address = ${provider.url}\nclick #provider-save`);
  await app.gone("#provider-form");
  await app.step("click #close-settings");
  await app.press("#model");
  await app.step(`click ${await named(/#pick-\S*made-up-1/)}`);
});
after(() => {
  app?.child.kill();
  provider?.stop();
});

test("diagrams are drawn, and the engine starts with the first", async () => {
  assert.deepEqual(engine(), []);
  await send("write ```mermaid⏎flowchart LR⏎  Ada --> Bob⏎```⏎⏎```mermaid⏎stateDiagram-v2⏎  [*] --> Here⏎```");
  await app.sees(/image "Diagram"[\s\S]*image "Diagram"/, 60_000);
  assert.notEqual(engine().length, 0);
});

test("a preview is used by a person: a press reaches it, and a link leads to a part of it", async () => {
  await send(`write \`\`\`html⏎<body style="margin:0;background:rgb(230,160,30)"><button style="position:absolute;left:10px;top:10px;width:180px;height:40px;border:0;background:white" onclick="this.style.background='rgb(20,120,200)'"></button><a href="#low" style="position:absolute;left:10px;top:100px;width:180px;height:40px;background:rgb(200,0,0)"></a><div id=low style="position:absolute;top:3000px;height:2000px;width:100%;background:rgb(0,130,0)"></div>⏎\`\`\``);
  // A preview has what was written when it was opened, so all of it has to be there.
  await app.sees(/rgb\(0,130,0\)[\s\S]*#regenerate/);
  await app.press('button "Preview"');
  const page = await named(/#peek-page-\d+/);
  await seen(page, 300, 400, [230, 160, 30]);
  await press(page, 50, 30);
  await seen(page, 50, 30, [20, 120, 200]);
  await press(page, 50, 120);
  await seen(page, 50, 120, [0, 130, 0]);
  // Loaded again it is a new page, at its beginning.
  await app.step("click #peek-again");
  await seen(await named(/#peek-page-\d+/), 50, 30, [255, 255, 255]);
  await app.step("click #peek-close");
});

test("a server's app gets what its tool gave, and calls the tool again", async () => {
  const project = path.join(app.home, "shop");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, ".mcp.json"), JSON.stringify({ mcpServers: { made: { command: process.execPath, args: [path.join(import.meta.dirname, "app-server.mjs")] } } }));
  await app.step("click #to-code");
  for (const button of ["#open-folder", "#pick-folder"]) await app.press(button);
  await app.pick(project);
  await app.press("#folders-save");
  await app.press('button "New session in shop"');
  await app.until("#message");
  await send('tool mcp__made__show {"colour":"rgb(0,130,0)"}');
  await app.until('button "Start them"');
  // A question takes no yes in its first moment.
  await app.step("wait 1.2");
  await app.step('click button "Start them"');
  await app.until("#allow");
  await app.step("wait 1.2");
  await app.step("click #allow");
  const page = await named(/#page \d+ tool \S+ \S+/);
  await seen(page, 50, 50, [0, 130, 0]);
  // Pressed, it calls its tool, and the user is asked once more.
  await press(page, 50, 50);
  await app.sees("Let the app from made use show?");
  await app.step("wait 1.2");
  await app.step('click button "Allow"');
  await seen(page, 50, 50, [20, 120, 200]);
  // The engine ends by itself: the app says so, and another one has the page again.
  const [its] = engine();
  process.kill(its.pid, "SIGKILL");
  await app.press('button "Connect and try again"');
  await seen(await named(/#page \d+ tool \S+ \S+/), 50, 50, [0, 130, 0]);
  assert.notEqual(engine()[0].pid, its.pid);
});

test("nothing of it runs on after the app is closed", async () => {
  const { left } = await app.quit();
  assert.deepEqual(left.map((p) => p.command), []);
});
