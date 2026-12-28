// Links that open the app at a session, as a press on one does it (try.mjs link, menu.mjs).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { wait } from "../../desktop/scripts/app-page.mjs";
import { env } from "./trial.mjs";

/** Puts made-up sessions with these ids into the app's data folder. */
export function linkable(folder, ids) {
  const sessions = path.join(folder, "code-sessions");
  mkdirSync(sessions, { recursive: true });
  const now = Date.now();
  for (const id of ids) {
    const session = { id, projectId: "none", title: id, createdAt: now, updatedAt: now, items: [], todos: [], mode: "ask" };
    writeFileSync(path.join(sessions, `${id}.json`), JSON.stringify(session));
  }
}

/** Has the system open the link to a session, whichever program that is, and waits until the app shows it. */
export async function follows(folder, id) {
  const link = `neuralgtr://session/${id}`;
  const [command, args] = { darwin: ["/usr/bin/open", [link]], win32: ["rundll32.exe", ["url.dll,FileProtocolHandler", link]] }[process.platform] ?? ["xdg-open", [link]];
  spawn(command, args, { env, stdio: "inherit", detached: true }).unref();
  // The app writes down which session its window shows.
  const kept = path.join(folder, "native-windows.json");
  const shown = () => (existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")).windows?.[0]?.active : undefined);
  for (let i = 0; shown() !== id; i++) {
    if (i === 120) {
      const log = path.join(folder, "logs", "main.log");
      throw new Error(`The link to ${id} wasn't followed; it shows ${shown()}.\n${existsSync(log) ? readFileSync(log, "utf8") : "(no log)"}`);
    }
    await wait(1000);
  }
}
