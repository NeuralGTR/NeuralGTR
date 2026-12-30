// The whole handover between the two packaged apps, as a user does it (try.mjs handover): a large made-up install, a no, a copy that is broken off
// from each side, one that goes through, and the Electron app again afterwards. The Electron app is the last one that was released. On a Mac the copy goes through a file
// (docs/product/desktop-core.md#the-copy-on-a-mac), so there the way to it differs, and what has to be true of it doesn't.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { evaluate, until, wait } from "./app-page.mjs";
import { copiedWrong, differ, madeCheckpoint, sums, wentBack } from "./checkpoints.mjs";
import { PORT } from "./serve.mjs";
import { OWN } from "./stage.mjs";
import { APP, dataOf, flatpakOf, holds, onlyForGitHub, programs, screen, tellLogs, uncounted } from "./trial.mjs";

const windows = process.platform === "win32";
const mac = process.platform === "darwin";
const KEY = "sk-planted-never-to-be-seen";
const CHATS = 3000;
const FILES = 40;
const SESSIONS = 300;
/** Files in the checkpoint that a rewind goes back to, each of a megabyte. */
const OBJECTS = 400;
const AT = 1_760_000_000_000;

/** Made-up chats and all the rest, one with a key where the Electron app may keep one. What a window may keep there is 10 MB. */
function madeUp() {
  const file = (i) => ({ id: `f${i}`, name: `notes ${i}.txt`, size: 1_000_000, kind: "text", text: "The opening", truncated: true, full: true });
  const chat = (i) => ({
    id: `c${i}`,
    title: `Made-up chat ${i}`,
    createdAt: AT + i * 60_000,
    updatedAt: AT + i * 60_000,
    messages: [
      { id: `c${i}-1`, role: "user", content: `Question ${i} about gardens`, ...(i < FILES ? { attachments: [file(i)] } : {}) },
      { id: `c${i}-2`, role: "assistant", content: `Answer ${i}. Water them early.` },
    ],
  });
  return {
    "neuralgtr.conversations.v1": Array.from({ length: CHATS }, (_, i) => chat(i)),
    "neuralgtr.projects.v1": [{ id: "w1", name: "Garden plans", instructions: "Be short", files: [], createdAt: 1 }],
    "neuralgtr.memory.v1": [{ id: "m1", text: "Grows tomatoes", createdAt: 1 }],
    "neuralgtr.settings.v1": { temperature: 0.2, systemPrompt: "Be kind", tips: false, defaults: 2 },
    "neuralgtr.providers.v1": [{ id: "x", kind: "anthropic", key: KEY }],
    "neuralgtr.search-backend.v1": { kind: "brave", key: KEY },
  };
}

/** What a user wrote, out of all that, without the empty chat that the app opens with and keeps. Runs in the page too, so it is on its own. */
function written(all) {
  const at = (name) => all[`neuralgtr.${name}.v1`];
  const chats = at("conversations").filter((c) => c.messages.length).map((c) => [c.id, c.title, c.createdAt, c.messages.map((m) => [m.id, m.content, (m.attachments ?? []).map((a) => a.id)])]);
  chats.sort((a, b) => a[2] - b[2]);
  return JSON.stringify([chats, at("projects").map((p) => [p.id, p.name, p.instructions]), at("memory").map((m) => [m.id, m.text]), at("settings").temperature, at("settings").systemPrompt]);
}

/** Puts it into the window, its big texts where the page keeps those. */
const PUT = `(async () => {
  for (const [k, v] of Object.entries(${JSON.stringify(madeUp())})) localStorage.setItem(k, JSON.stringify(v));
  const db = await new Promise((yes, no) => {
    const r = indexedDB.open("neuralgtr-files", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("texts");
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
  const all = db.transaction("texts", "readwrite");
  for (let i = 0; i < ${FILES}; i++) all.objectStore("texts").put(("line " + i + " of the notes\\n").repeat(60000).slice(0, 1000000), "f" + i);
  await new Promise((yes, no) => ((all.oncomplete = yes), (all.onerror = () => no(all.error))));
  db.close();
  return true;
})()`;
const HAS = `(async () => {
  const all = Object.fromEntries(${JSON.stringify(["conversations", "projects", "memory", "settings"].map((n) => `neuralgtr.${n}.v1`))}.map((k) => [k, JSON.parse(localStorage.getItem(k) ?? "[]")]));
  const db = await new Promise((yes, no) => {
    const r = indexedDB.open("neuralgtr-files");
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
  const texts = await new Promise((yes, no) => {
    const r = db.transaction("texts").objectStore("texts").getAll();
    r.onsuccess = () => yes(r.result);
    r.onerror = () => no(r.error);
  });
  db.close();
  return { written: (${written})(all), texts: texts.length, chars: texts.reduce((n, t) => n + t.length, 0) };
})()`;

/** How far the page came: what it loaded, how long each took, and what came back. */
const PAGE = `JSON.stringify({ state: document.readyState, scripts: document.scripts.length, react: Object.keys(document).some((k) => k.startsWith("__react")) })`;

export async function handsOver(all, folder) {
  const middle = all.indexOf("--");
  const [ours, theirs] = [all.slice(0, middle), all.slice(middle + 1)];
  if (middle < 0 || !theirs.length) throw new Error("It needs both apps, with -- between them.");
  const [native, other, meeting] = [dataOf(ours, OWN), dataOf(theirs, "NeuralGTR"), path.join(os.homedir(), ".neuralgtr")];
  onlyForGitHub([native, other, meeting]);
  const [NATIVE, ELECTRON] = [APP, process.platform === "darwin" ? "com.neuralgtr.desktop" : "NeuralGTR"];
  const s = screen(folder);
  const own = programs({});
  const begun = Date.now();
  const step = (words) => console.log(`${String(Math.round((Date.now() - begun) / 1000)).padStart(4)} s  ${words}`);
  const door = path.join(meeting, "handover", "door.json");
  const ASK = "Copy your data to the new NeuralGTR?";

  /** Answers the system's own question box, and sees it go. */
  const answer = async (button) => {
    await s.tap(ELECTRON, button, ASK);
    await until(`"${ASK}" goes after "${button}"`, async () => !(await s.shows(ELECTRON)).includes(ASK), () => s.shows(ELECTRON), 20);
  };
  /** Until much of it came over, and not all of it. */
  const halfway = async () => {
    const staged = path.join(native, "handover");
    for (const end = Date.now() + 90_000; ; await wait(20)) {
      if (existsSync(path.join(staged, "list.json"))) throw new Error("All of it came before it could be broken off.");
      if (existsSync(staged) && readdirSync(staged).length > CHATS / 2) return;
      if (Date.now() > end) throw new Error(`Nothing much came over.\n${await s.shows(NATIVE)}\n${await s.shows(ELECTRON)}`);
    }
  };
  const nothingHere = () => {
    if (existsSync(path.join(native, "handover"))) throw new Error("What came over of a copy that was broken off is still there.");
    const came = holds(native, ["Made-up chat 1", "Made-up session 1"]);
    if (came.size) throw new Error(`From a copy that was broken off, there is ${[...came].join(", ")}.`);
  };
  const openElectron = () => own.start(theirs, ["--force-renderer-accessibility"]);
  /** Its first start asks where chats should run, over everything else. Chromium writes the answer down up to a minute later: ended before that, it asks again. */
  const isBack = () =>
    until("The Electron app is back", async () => {
      const said = await s.shows(ELECTRON);
      if (!said.includes("Where should your chats run?")) return said.includes("Settings");
      await s.tap(ELECTRON, "Close where should your chats run?");
      return true;
    }, () => s.shows(ELECTRON));
  const toData = async () => {
    await isBack();
    await s.tap(ELECTRON, "Settings");
    await s.tap(ELECTRON, "Your data");
  };
  /** Until the system's question box is there. A Flatpak doesn't see the other app, so there a press first opens the page to download it. */
  const asks = async () => {
    const press = () => s.tap(ELECTRON, "Copy\u2026", "Move to the new NeuralGTR");
    await press();
    if (flatpakOf(theirs)) {
      await s.sees(ELECTRON, "Download the new NeuralGTR, install it and open it once.");
      await press();
    }
    await s.sees(ELECTRON, ASK);
  };
  const gives = async () => {
    await asks();
    await answer("Copy");
  };

  const shed = path.join(folder, "shed");
  mkdirSync(shed);
  for (const f of [native, other]) uncounted(f);
  // As the update feed names the release to move to, which can't be reached here.
  const version = process.env.ELECTRON;
  if (!version) throw new Error("ELECTRON must be the Electron app's version.");
  const named = { version: "1.0.0", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v1.0.0" };
  const feed = path.join(other, "new-app.json");
  writeFileSync(feed, JSON.stringify({ of: version, app: named, moved: false }));
  writeFileSync(path.join(other, "code-projects.json"), JSON.stringify([{ id: "p1", name: "Shed", root: shed, network: true, sandbox: true, addedAt: 1 }]));
  mkdirSync(path.join(other, "code-sessions"));
  for (let i = 0; i < SESSIONS; i++) {
    const session = { id: `s${i}`, projectId: "p1", title: `Made-up session ${i}`, createdAt: AT + i, updatedAt: AT + i, items: [{ kind: "user", id: `u${i}`, text: `Task ${i} for the shed`, at: AT + i }], todos: [], mode: "ask" };
    writeFileSync(path.join(other, "code-sessions", `s${i}.json`), JSON.stringify(session));
  }
  const checkpoint = madeCheckpoint(path.join(other, "snapshots"), shed, OBJECTS, 1_000_000);
  const snapshots = sums(path.join(other, "snapshots"));

  try {
    const seed = own.start(theirs, [`--remote-debugging-port=${PORT}`]);
    let last;
    const page = (what) => () => evaluate(PORT, what).catch((e) => ((last = e), null));
    await until("The made-up data", page(PUT), () => String(last));
    const says = `["The new NeuralGTR is here.", "Move to the new NeuralGTR"].every((words) => document.body.innerText.includes(words))`;
    await until("The message that the new app is here", page(says), () => String(last), 30);
    // Chromium writes it down a little later. On Windows also what it encrypts the provider keys with: ended before that, the app
    // couldn't read them at its next start, and the copy wouldn't name them.
    await wait(8000);
    if (windows) {
      const local = path.join(other, "Local State");
      const text = () => (existsSync(local) ? readFileSync(local, "utf8") : "(no Local State)");
      await until("Chromium's own key on disk", () => text().includes('"encrypted_key"'), () => Object.keys(text().startsWith("{") ? JSON.parse(text()) : { [text()]: 0 }).join(", "), 30);
    }
    await own.stop(seed);
    // Without it a Flatpak offers no move. The others do, and with it a Mac would open the release's page over the trial.
    if (!flatpakOf(theirs)) rmSync(feed);
    step("The Electron app says that the new one is here.");
    step(`The Electron app has made-up data: ${CHATS} chats, ${FILES} files, ${SESSIONS} sessions, ${OBJECTS} MB to go back to.`);

    let electron = openElectron();
    let app = own.start(ours);
    const theEnd = async (from) => {
      const over = /Everything is here\.|Almost everything is here\.|Nothing was copied/;
      await until("The end of the copy", async () => over.test(await s.shows(NATIVE)), async () => `${await s.shows(NATIVE)}\n${await s.shows(ELECTRON)}\n${existsSync(meeting) ? readdirSync(meeting, { recursive: true }).join("\n") : "(they never met)"}`, 300);
      return Math.round((Date.now() - from) / 1000);
    };
    let took;
    if (mac) {
      const file = path.join(other, "handover-copy", "copy");
      const parts = () => (existsSync(path.dirname(file)) ? readdirSync(path.dirname(file)) : []);
      await s.sees(NATIVE, "Your earlier chats are still on this computer");
      await toData();
      await asks();
      if (parts().length) throw new Error("Something was written before the yes.");
      await answer("Cancel");
      await wait(5000);
      if (parts().length) throw new Error("Something was written after a no.");
      step("After a no nothing is written.");

      await gives();
      await until("Half a copy", () => parts().includes("copy.part"), () => parts().join(), 60);
      await own.stop(electron, "SIGKILL");
      if (parts().includes("copy")) throw new Error("All of it was written before the Electron app was ended.");
      await wait(5000);
      if ((await s.shows(NATIVE)).includes("is ready, with")) throw new Error("Half a copy is offered.");
      electron = openElectron();
      await toData();
      await until("The half copy goes", () => !parts().length, () => parts().join(), 30);
      step("The Electron app was ended in the middle: nothing is offered, and its next start leaves nothing of it.");

      await gives();
      await s.sees(ELECTRON, "Your copy is ready.");
      if ((statSync(file).mode & 0o077) !== 0) throw new Error("Others can open the copy.");
      if (holds(path.dirname(file), [KEY]).size) throw new Error("A key is in the copy.");
      await s.sees(NATIVE, `with ${CHATS.toLocaleString("en")} chats. Add it here?`);
      await s.tap(NATIVE, "Add", "Copy your data");
      await halfway();
      await own.stop(app, "SIGKILL");
      app = own.start(ours);
      await s.sees(NATIVE, "NeuralGTR was closed before everything was here.");
      nothingHere();
      if (!existsSync(file)) throw new Error("The copy is gone, and nothing of it was added.");
      step("The native app was ended in the middle: it says so at its next start, and the copy still waits.");

      const from = Date.now();
      await s.tap(NATIVE, "Try again");
      took = await theEnd(from);
      await until("The copy goes once it was added", () => !existsSync(file), () => parts().join(), 30);
    } else {
      await s.tap(NATIVE, "Copy", "Copy your data");
      await s.sees(NATIVE, "Confirm it in the other app");
      await toData();
      const before = existsSync(door);
      await asks();
      if (before || existsSync(door)) throw new Error("The way was open before the yes.");
      await answer("Cancel");
      await wait(5000);
      if (existsSync(door)) throw new Error("The way is open after a no.");
      nothingHere();
      await s.sees(NATIVE, "Confirm it in the other app");
      step("After a no nothing is sent.");

      await gives();
      await halfway();
      await own.stop(app, "SIGKILL");
      if (existsSync(path.join(native, "handover", "list.json"))) throw new Error("All of it came before the native app was ended.");
      await s.sees(ELECTRON, "It was interrupted, so nothing was copied.");
      app = own.start(ours);
      await s.sees(NATIVE, "NeuralGTR was closed before everything was here.");
      nothingHere();
      step("The native app was ended in the middle: it says so at its next start, and nothing half done is left.");

      await s.tap(NATIVE, "Try again");
      await s.sees(NATIVE, "Confirm it in the other app");
      await gives();
      await halfway();
      await own.stop(electron, "SIGKILL");
      await s.sees(NATIVE, "The other app was closed or stopped answering.");
      nothingHere();
      step("The Electron app was ended in the middle: the native app says so, and nothing half done is left.");

      electron = openElectron();
      await s.tap(NATIVE, "Try again");
      await s.sees(NATIVE, "Confirm it in the other app");
      await toData();
      const from = Date.now();
      await gives();
      took = await theEnd(from);
    }
    // The window still changes then, and a screen reader may get only the first part of it: what is missing is looked for again.
    let said = "";
    const lacks = () => [`${CHATS.toLocaleString("en")} chats`, "Anthropic", "Search engine"].filter((words) => !said.includes(words));
    const whole = async () => ((said = await s.shows(NATIVE)), said.includes("Nothing was copied") || !lacks().length);
    await until("The whole result", whole, () => `It doesn't say ${lacks().join(", ")}.\n${said}`, 20);
    console.log(said);
    if (said.includes("Nothing was copied")) throw new Error("The copy failed.");
    await s.tap(NATIVE, "Done");
    await s.sees(NATIVE, `Made-up chat ${CHATS - 1}`);
    await own.stop(app);

    const wanted = ["Made-up chat 0", `Question ${CHATS - 1} about gardens`, "Garden plans", "Grows tomatoes", "Be kind", "Shed", "Made-up session 0", `Task ${SESSIONS - 1} for the shed`, `line ${FILES - 1} of the notes`];
    const came = holds(native, [...wanted, KEY]);
    const missing = wanted.filter((w) => !came.has(w));
    if (missing.length) throw new Error(`Not in the native app's data: ${missing.join(", ")}`);
    const wrong = copiedWrong(snapshots, path.join(native, "snapshots"));
    if (wrong.length) throw new Error(`What a rewind goes back to came over changed, in ${wrong.length} files:\n${wrong.slice(0, 40).join("\n")}`);
    const notBack = wentBack(path.join(native, "snapshots"), shed, checkpoint);
    if (notBack.length) throw new Error(`A rewind doesn't give back what was there, in ${notBack.length} files:\n${notBack.slice(0, 40).join("\n")}`);
    if (came.has(KEY) || holds(meeting, [KEY]).size) throw new Error("A key came over.");
    if (existsSync(door)) throw new Error("The way is still open.");
    step(`After a yes everything is there, in ${took} s, a rewind gives back all ${checkpoint.files.size} files, and no key came.`);

    // Going back: without the native app and all it had.
    await own.stop(electron);
    rmSync(native, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    own.start(theirs, ["--force-renderer-accessibility", `--remote-debugging-port=${PORT}`]);
    await isBack();
    await s.sees(ELECTRON, `Made-up chat ${CHATS - 1}`);
    const has = await until("What the Electron app has", page(HAS), () => String(last));
    if (has.written !== written(madeUp())) {
      const [was, is] = [written(madeUp()), has.written];
      let at = 0;
      while (at < was.length && was[at] === is[at]) at++;
      const near = (text) => text.slice(Math.max(0, at - 80), at + 200);
      throw new Error(`The Electron app has something else, from ${at}. It had:\n${near(was)}\nIt has:\n${near(is)}`);
    }
    if (has.texts !== FILES || has.chars !== FILES * 1_000_000) throw new Error(`The Electron app has ${has.texts} files with ${has.chars} characters.`);
    const changed = differ(snapshots, sums(path.join(other, "snapshots")));
    if (changed.length) throw new Error(`What the Electron app goes back to has changed, in ${changed.length} files:\n${changed.slice(0, 40).join("\n")}`);
    const sessions = holds(path.join(other, "code-sessions"), Array.from({ length: SESSIONS }, (_, i) => `Task ${i} for the shed`));
    if (sessions.size !== SESSIONS) throw new Error(`The Electron app has ${sessions.size} sessions.`);
    await s.tap(ELECTRON, "Code");
    await s.sees(ELECTRON, `Made-up session ${SESSIONS - 1}`);
    step("Back in the Electron app, everything is as it was.");
  } catch (e) {
    await s.picture(path.join(process.cwd(), "screen.png"));
    // Whether the page answers at all, and whether its scripts have started it. The log, told below, names a file that didn't come.
    console.log("The Electron app's page:", await evaluate(PORT, PAGE).catch((no) => no.message));
    tellLogs([native, other]);
    throw e;
  } finally {
    await own.stopAll();
    for (const f of [native, other, meeting]) rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
