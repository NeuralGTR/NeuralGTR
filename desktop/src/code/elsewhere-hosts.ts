/**
 * Which other computers there are to choose from (docs/product/remote.md#projects-over-ssh-and-in-wsl): the names in the
 * user's own SSH config, read as text, and this PC's WSL distributions. Nothing is connected to here.
 */

import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { sshConfigHosts, wslDistros } from "@/lib/elsewhere/target";

const MAX_FILES = 50;

/** The names in `~/.ssh/config` and the files it includes. */
export function sshHosts(home = os.homedir()): string[] {
  const dir = path.join(home, ".ssh");
  const seen = new Set<string>();
  const hosts = new Set<string>();
  const read = (file: string) => {
    if (seen.has(file) || seen.size >= MAX_FILES) return;
    seen.add(file);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return;
    }
    const found = sshConfigHosts(text);
    for (const h of found.hosts) hosts.add(h);
    for (const inc of found.includes) for (const f of matching(inc.startsWith("~/") ? path.join(home, inc.slice(2)) : path.resolve(dir, inc))) read(f);
  };
  read(path.join(dir, "config"));
  return [...hosts];
}

/** `*` and `?` in the last part of the path, as people write `Include config.d/*`. */
function matching(file: string): string[] {
  const name = path.basename(file);
  if (!/[*?]/.test(name)) return [file];
  const re = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  try {
    return readdirSync(path.dirname(file)).filter((f) => re.test(f) && (!f.startsWith(".") || name.startsWith("."))).sort().map((f) => path.join(path.dirname(file), f));
  } catch {
    return [];
  }
}

/** This PC's WSL distributions, the default one first; none anywhere but on Windows. */
export async function wslList(): Promise<string[]> {
  if (process.platform !== "win32") return [];
  return new Promise((resolve) => execFile("wsl.exe", ["--list", "--quiet"], { encoding: "buffer", timeout: 10_000, windowsHide: true }, (e, out) => resolve(e ? [] : wslDistros(out))));
}
