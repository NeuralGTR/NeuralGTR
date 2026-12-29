/**
 * Projects over SSH and in WSL in the app (docs/product/remote.md#projects-over-ssh-and-in-wsl): the main process holds
 * each window's connection (elsewhere.ts) and passes the protocol between it and the page. What the page can't decide
 * is asked here, in the system's own dialog: putting NeuralGTR's file on the other computer, and which of its folders
 * the agent may work in.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, BrowserWindow, dialog, ipcMain, type WebContents } from "electron";

import { ELSEWHERE_CLOSE, ELSEWHERE_LOOK, ELSEWHERE_OPEN, cleanFolders, type ElsewhereChoices } from "@/lib/elsewhere/protocol";
import { cleanTarget, targetId, targetName, type Target } from "@/lib/elsewhere/target";

import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { isAppUrl } from "../policy.js";

import { connectElsewhere, packageFrom, terminalCommand, type Elsewhere, type Package } from "./elsewhere.js";
import { sshHosts, wslList } from "./elsewhere-hosts.js";
import { insideFlatpak } from "./host-command.js";
import { ToolError } from "./rules.js";

const say = translator("desktop.elsewhere", appLocale);
const MAX_RECENT = 10;

// The main process is one bundle, dist/main.js, so this is dist/ (agent-host.ts).
const here = path.dirname(fileURLToPath(import.meta.url));
/** ngtr's file (scripts/build-cli.mjs), the one that is sent. */
const ngtrFile = () => (app.isPackaged ? path.join(process.resourcesPath, "cli", "ngtr.cjs") : path.join(here, "..", "build", "cli", "ngtr.cjs"));

let pack: Package | null = null;
function thePackage(): Package {
  const file = ngtrFile();
  if (!existsSync(file)) throw new ToolError(say("noFile"));
  // Read once per run of a packaged app; a run from source may have built it again.
  if (!pack || !app.isPackaged) pack = packageFrom(file, app.getVersion());
  return pack;
}

const recentFile = () => path.join(app.getPath("userData"), "elsewhere.json");
function recent(): Target[] {
  try {
    const v: unknown = JSON.parse(readFileSync(recentFile(), "utf8"));
    return Array.isArray(v) ? v.map(cleanTarget).filter((t): t is Target => t !== null).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}
const keep = (t: Target, on: boolean) => {
  const rest = recent().filter((r) => targetId(r) !== targetId(t));
  writeFileSync(recentFile(), JSON.stringify((on ? [t, ...rest] : rest).slice(0, MAX_RECENT)), { mode: 0o600 });
};

interface Held {
  target: Target;
  link: Elsewhere;
}

export function installElsewhere(): void {
  const held = new Map<WebContents, Held>();
  const watched = new WeakSet<WebContents>();
  const drop = (w: WebContents) => {
    held.get(w)?.link.close();
    held.delete(w);
  };
  const mine = (w: WebContents): Held => {
    const h = held.get(w);
    if (!h) throw new ToolError("Not connected to another computer.");
    return h;
  };
  const ask = async (w: WebContents, message: string, detail: string, yes: string): Promise<boolean> => {
    const options = { type: "question" as const, message, detail, buttons: [say("cancel"), yes], defaultId: 1, cancelId: 0, noLink: true };
    const win = BrowserWindow.fromWebContents(w);
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return response === 1;
  };

  const calls: Record<string, (w: WebContents, a: Record<string, unknown>) => unknown> = {
    "elsewhere:choices": async (): Promise<ElsewhereChoices> => ({ recent: recent(), ssh: insideFlatpak ? [] : sshHosts(), wsl: process.platform === "win32" ? await wslList() : null }),
    "elsewhere:forget": (_w, a) => {
      const t = cleanTarget(a.target);
      if (t) keep(t, false);
      return true;
    },
    "elsewhere:connect": (w, a) => {
      const target = cleanTarget(a.target);
      if (!target) throw new ToolError("That isn't a computer NeuralGTR can connect to.");
      const p = thePackage();
      drop(w);
      const send = (channel: string, data: unknown) => {
        if (!w.isDestroyed() && isAppUrl(w.getURL())) w.send(channel, data);
      };
      if (!watched.has(w)) {
        watched.add(w);
        // The page that asked is gone (closed, or loaded again): so is what it was connected to. The agent there goes on.
        w.once("destroyed", () => drop(w));
        w.on("did-navigate", () => drop(w));
      }
      const link = connectElsewhere({
        target,
        pack: p,
        ask: false,
        onState: (state) => {
          if (state.status === "live") keep(target, true);
          send("elsewhere:state", { target, state });
        },
        onMessage: (line) => {
          try {
            const m: unknown = JSON.parse(line);
            if (m && typeof m === "object") send("elsewhere:message", m);
          } catch {
            // Not a message.
          }
        },
      });
      held.set(w, { target, link });
      return link.state();
    },
    "elsewhere:install": async (w) => {
      const { link, target } = mine(w);
      const s = link.state();
      if (s.status !== "asking") return false;
      const name = targetName(target);
      const { plan } = s;
      const yes = await ask(w, say("installMessage", { name }), say("installDetail", { name, version: plan.version, dir: plan.dir, size: Math.max(1, Math.round(plan.size / 1e6)), node: plan.node }), say("install"));
      // Still the same question: the connection may have dropped or changed while the dialog was open.
      if (yes && link.state() === s) link.install();
      return yes;
    },
    "elsewhere:look": async (w, a) => {
      const list = cleanFolders(await mine(w).link.ask(ELSEWHERE_LOOK, { path: String(a.path ?? "") }));
      if (!list) throw new ToolError("The other computer gave no answer that makes sense.");
      return list;
    },
    "elsewhere:open-folder": async (w, a) => {
      const { link, target } = mine(w);
      // The full path as that computer has it: what the dialog names is what is opened.
      const list = cleanFolders(await link.ask(ELSEWHERE_LOOK, { path: String(a.path ?? "") }));
      if (!list) throw new ToolError("The other computer gave no answer that makes sense.");
      const name = targetName(target);
      if (!(await ask(w, say("openMessage", { folder: list.path, name }), say("openDetail", { name }), say("open")))) return null;
      return link.ask(ELSEWHERE_OPEN, { path: list.path });
    },
    "elsewhere:close-folder": (w, a) => mine(w).link.ask(ELSEWHERE_CLOSE, { project: String(a.project ?? "") }),
    "elsewhere:send": (w, a) => {
      mine(w).link.send(a.message);
      return true;
    },
    "elsewhere:retry": (w) => {
      mine(w).link.retry();
      return true;
    },
    "elsewhere:close": (w) => {
      drop(w);
      return true;
    },
    /** What to type in a terminal here for one of ngtr's commands there. Shown and copied, never run. */
    "elsewhere:command": (w, a) => {
      const { target } = mine(w);
      const [cmd, args] = terminalCommand(target, "", a.what === "login" ? ["login"] : ["models", "add", "PROVIDER"]);
      return [cmd, ...args].map((x) => (/^[\w@%+=:,./~-]+$/.test(x) ? x : `"${x.replace(/["\\$`]/g, "\\$&")}"`)).join(" ");
    },
  };

  for (const [channel, fn] of Object.entries(calls))
    ipcMain.handle(channel, async (e, a: unknown) => {
      if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
      try {
        return { ok: true, value: await fn(e.sender, (a && typeof a === "object" ? a : {}) as Record<string, unknown>) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });
  app.on("before-quit", () => {
    for (const w of [...held.keys()]) drop(w);
  });
}
