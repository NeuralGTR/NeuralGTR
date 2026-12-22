/**
 * `ngtr ssh <host> [folder]` and `ngtr wsl [distribution] [folder]` (docs/product/remote.md#from-a-terminal): ngtr on
 * another computer, in this terminal. The same version is put there first, after asking, over the system's own `ssh`,
 * which asks its questions (a password, an unknown host key) itself. Then it is that computer's ngtr in this terminal, so its
 * questions are asked there and answered by the person at the keyboard.
 */

import { spawn } from "node:child_process";
import os from "node:os";

import type { LinkState, Trouble } from "@/lib/elsewhere/machine";
import { cleanTarget, sshTarget, targetName, type Target } from "@/lib/elsewhere/target";

import { connectElsewhere, packageFrom, terminalCommand, type Package } from "../src/code/elsewhere.js";
import { wslList } from "../src/code/elsewhere-hosts.js";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.elsewhere", ngtrLocale);

function why(t: Trouble, name: string, detail: string): string {
  switch (t) {
    case "host-key":
    case "host-key-changed":
      return say("hostKey", { name });
    case "sign-in":
      return say("signIn", { name });
    case "unreachable":
      return say("unreachable", { name });
    case "no-node":
      return say("noNode", { name });
    case "old-node":
      return say("oldNode", { name, version: detail });
    case "unsupported":
      return say("unsupported", { name });
    case "no-program":
      return say("noProgram");
    case "install":
      return say("installFailed", { name });
    case "stopped":
    case "other":
      return say("failed", { name });
  }
}

/** Puts this version there when it isn't yet. False when the person said no. */
async function prepare(target: Target, pack: Package, confirm: (q: string) => Promise<boolean>, write: (t: string) => void): Promise<boolean> {
  const name = targetName(target);
  return new Promise((resolve, reject) => {
    let asked = false;
    const onState = (s: LinkState) => {
      if (s.status === "asking" && !asked) {
        asked = true;
        void confirm(`${say("install", { name, version: s.plan.version, dir: s.plan.dir, size: Math.max(1, Math.round(s.plan.size / 1e6)), node: s.plan.node })} `).then((yes) => {
          if (yes) {
            write(`${say("installing")}\n`);
            return link.install();
          }
          link.close();
          resolve(false);
        }, reject);
      }
      if (s.status === "starting") {
        link.close();
        resolve(true);
      }
      if (s.status === "failed") reject(new Error([why(s.trouble, name, s.detail), s.detail && s.trouble !== "old-node" ? `(${s.detail})` : ""].filter(Boolean).join(" ")));
    };
    const link = connectElsewhere({ target, pack, ask: true, onlyInstall: true, onState, onMessage: () => undefined });
  });
}

/** `ssh`'s own exit code for a connection that failed or broke, not the program it ran. */
const SSH_LOST = 255;

export async function elsewhereCommand(kind: "ssh" | "wsl", args: string[], script: string, version: string, confirm: (q: string) => Promise<boolean>): Promise<number> {
  const write = (t: string) => void process.stderr.write(t);
  const rest = [...args];
  let target: Target | null;
  if (kind === "ssh") {
    const typed = rest.shift();
    if (!typed || typed.startsWith("-")) throw new Error(say("sshUsage"));
    target = sshTarget(typed);
    if (!target) throw new Error(say("notAHost", { host: typed }));
  } else {
    if (process.platform !== "win32") throw new Error(say("wslOnWindows"));
    const there = await wslList();
    if (!there.length) throw new Error(say("noWsl"));
    // Without a name, the default distribution: `ngtr wsl ~/project`.
    target = cleanTarget({ kind: "wsl", distro: rest[0] && there.includes(rest[0]) ? rest.shift() : there[0] });
    if (!target) throw new Error(say("noWsl"));
  }
  // A folder there, or another of ngtr's commands after `--` (`ngtr ssh devbox -- models add ...`).
  const other = rest[0] === "--";
  if (other) rest.shift();
  const folder = !other && rest[0] && !rest[0].startsWith("-") ? rest.shift()! : "";
  if (!folder && !(other && rest.length)) throw new Error(say("whichFolder", { command: `ngtr ${kind} ${args.length ? args[0] : ""}`.trimEnd() }));
  const name = targetName(target);
  if (!(await prepare(target, packageFrom(script, version), confirm, write))) {
    write(`${say("notInstalled", { name })}\n`);
    return 1;
  }
  let run = rest;
  for (;;) {
    const [cmd, words] = terminalCommand(target, folder, run);
    const code = await new Promise<number>((resolve, reject) => {
      const c = spawn(cmd, words, { stdio: "inherit", cwd: os.homedir() });
      c.once("error", reject);
      c.once("close", (n) => resolve(n ?? 1));
    });
    if (target.kind !== "ssh" || code !== SSH_LOST || !process.stdin.isTTY || other) return code;
    // The session is saved there as it goes: the next connection picks it up.
    if (!(await confirm(`\n${say("lost", { name })} `))) return code;
    run = rest.includes("--continue") || rest.includes("-c") ? rest : [...rest, "--continue"];
  }
}
