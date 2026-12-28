// "Show in the apps menu" of a copy on Linux that nothing installed (try.mjs menu), on a desktop: it isn't in the menu, a press in Settings puts it
// there, the menu starts it, links open it, and it is gone again once that is off or the copy is deleted (docs/product/desktop-core.md#links-that-open-the-app).
// The desktop is Xfce (press/desktop.sh), whose application finder has the entries of its menu.
import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { until, wait } from "../../desktop/scripts/app-page.mjs";
import { follows, linkable } from "./links.mjs";
import { ID, NAME, OWN } from "./stage.mjs";
import { APP, dataOf, onlyForGitHub, programs, run, screen, tellLogs } from "./trial.mjs";
import { HOSTED } from "./use.mjs";

const FINDER = "xfce4-appfinder";
const SWITCH = "Show in the apps menu";
const LINKS = "x-scheme-handler/neuralgtr";

export async function opensFromMenu(command, folder) {
  const data = dataOf(command, OWN);
  onlyForGitHub([data]);
  const share = path.join(os.homedir(), ".local", "share");
  const entry = path.join(share, "applications", `${ID}.desktop`);
  const icon = path.join(share, "icons", "hicolor", "512x512", "apps", `${ID}.png`);
  if (existsSync(entry)) throw new Error(`${entry} is there already.`);
  const s = screen(folder);
  const own = programs({});
  const begun = Date.now();
  const step = (words) => console.log(`${String(Math.round((Date.now() - begun) / 1000)).padStart(4)} s  ${words}`);
  const opener = async () => (await run("xdg-mime", ["query", "default", LINKS], 1)).said;
  const runs = async () => (await run("pgrep", ["-f", "^([^ ]*/)?neuralgtr-native( |$)"], 1)).code === 0;
  const closes = async () => {
    await s.quit(APP);
    await until("No program of it is left", async () => !(await runs()), () => s.shows(APP), 60);
  };
  const keys = async (...words) => {
    const { code, said } = await run("xdotool", words, 1);
    if (code !== 0) throw new Error(`xdotool ${words.join(" ")}: ${said}`);
  };
  /** Opens the menu's finder and looks for the app in it, as a user types its name. `start` starts what it found. */
  const finds = async (there, start = false) => {
    const finder = own.start(["/usr/bin/xfce4-appfinder", "--disable-server"]);
    // Every desktop has a file manager: without it the list isn't read yet, and nothing is said about ours.
    await s.sees(FINDER, "File Manager");
    const has = async () => (await s.shows(FINDER)).includes(NAME);
    if ((await has()) !== there) throw new Error(`${NAME} is ${there ? "not " : ""}in the menu:\n${await s.shows(FINDER)}`);
    if (start) {
      await keys("search", "--sync", "--onlyvisible", "--class", FINDER, "windowactivate", "--sync");
      await keys("type", "--delay", "80", NAME);
      await until("Only the app is found", async () => (await has()) && !(await s.shows(FINDER)).includes("File Manager"), () => s.shows(FINDER), 20);
      await s.picture(path.join(process.cwd(), "menu.png"));
      await keys("key", "Return");
    }
    else await own.stop(finder);
  };
  const settings = async () => {
    own.start(command);
    await s.tap(APP, "Settings");
  };
  /** What the desktop has of it, or nothing. */
  const isThere = async (there) => {
    await until(`The entry is ${there ? "there" : "gone"}`, () => existsSync(entry) === there && existsSync(icon) === there, () => s.shows(APP), 20);
    await until(`Links ${there ? "are" : "aren't"} the app's`, async () => ((await opener()) === `${ID}.desktop`) === there, opener, 20);
  };

  try {
    await finds(false);
    if (await opener()) throw new Error(`Something opens such links already: ${await opener()}`);
    own.start(command);
    await s.tap(APP, HOSTED);
    await s.sees(APP, "New chat");
    await closes();
    await finds(false);
    step("Started and closed, it added nothing to the menu.");

    await settings();
    await s.tap(APP, SWITCH);
    await isThere(true);
    await closes();
    const words = readFileSync(entry, "utf8");
    console.log(words);
    const starts = /^TryExec=(.*)$/m.exec(words)[1];
    await finds(true, true);
    await s.sees(APP, "New chat");
    step("After a press in Settings it is in the menu, and the menu starts it.");
    await closes();

    const ids = ["linkone", "linktwo"];
    linkable(data, ids);
    // The first with the app closed, the second with it open.
    for (const id of ids) await follows(data, id);
    step("Links open it, closed and open.");
    await closes();

    await settings();
    await s.tap(APP, SWITCH);
    await isThere(false);
    await closes();
    await finds(false);
    step("Turned off, nothing of it is left.");

    await settings();
    await s.tap(APP, SWITCH);
    await isThere(true);
    await closes();
    await finds(true);
    rmSync(starts);
    await wait(1000);
    await finds(false);
    step("Once the program is deleted, the menu doesn't show it any more.");
  } catch (e) {
    await s.picture(path.join(process.cwd(), "screen.png"));
    tellLogs([data]);
    throw e;
  } finally {
    await own.stopAll();
    // One that the menu or a link started isn't a child of this.
    await run("pkill", ["-f", "^([^ ]*/)?neuralgtr-native( |$)"], 1).catch(() => undefined);
    for (const f of [data, entry, icon]) rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
