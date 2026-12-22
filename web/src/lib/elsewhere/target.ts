/**
 * Another computer NeuralGTR Code can work on: one reached over SSH, or a WSL distribution on this PC
 * (docs/product/remote.md#projects-over-ssh-and-in-wsl). What the user types or picks becomes a checked `Target` here,
 * and only a `Target` becomes a command line (`targetCommand`): it is given to the system's `ssh` or `wsl.exe` as
 * separate arguments, and nothing in it can be read as an option.
 */

export type Target =
  /** `host`: a name from the user's SSH config or an address, with `user@` when given. */
  | { kind: "ssh"; host: string; port?: number }
  | { kind: "wsl"; distro: string };

/** A host as `ssh` takes it: `[user@]name`. Never a leading `-`, and no spaces, quotes or shell characters. */
const HOST = /^(?:[A-Za-z0-9_][\w.+-]{0,63}@)?[A-Za-z0-9_][A-Za-z0-9_.-]{0,252}$/;
const DISTRO = /^[A-Za-z0-9_][\w. -]{0,62}\w$|^\w$/;

/** What was typed as an SSH address (`host`, `user@host`, `host:2222`, `ssh://user@host:2222`), or null. */
export function sshTarget(typed: string): Target | null {
  const m = /^(?:ssh:\/\/)?([^:/]+)(?::(\d{1,5}))?\/?$/.exec(typed.trim());
  return m ? cleanTarget({ kind: "ssh", host: m[1], ...(m[2] ? { port: Number(m[2]) } : {}) }) : null;
}

/** An unknown value as a target, or null. */
export function cleanTarget(raw: unknown): Target | null {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (t.kind === "wsl") return typeof t.distro === "string" && DISTRO.test(t.distro) ? { kind: "wsl", distro: t.distro } : null;
  if (t.kind !== "ssh" || typeof t.host !== "string" || !HOST.test(t.host)) return null;
  if (t.port === undefined) return { kind: "ssh", host: t.host };
  return Number.isInteger(t.port) && (t.port as number) > 0 && (t.port as number) < 65536 ? { kind: "ssh", host: t.host, port: t.port as number } : null;
}

/** The target as one string: a key for remembering it, and what `ngtr ssh` takes. */
export const targetId = (t: Target): string => (t.kind === "wsl" ? `wsl:${t.distro}` : `ssh:${t.host}${t.port ? `:${t.port}` : ""}`);
/** Its name for people. */
export const targetName = (t: Target): string => (t.kind === "wsl" ? t.distro : t.host.replace(/^.*@/, ""));

/**
 * The names in an SSH config file's `Host` lines that name one computer (no patterns), in order. `include` lines are
 * returned for the caller to read.
 */
export function sshConfigHosts(text: string): { hosts: string[]; includes: string[] } {
  const hosts: string[] = [];
  const includes: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(host|include)(?:\s+|\s*=\s*)(.+?)\s*$/i.exec(line);
    if (!m) continue;
    const words = m[2].match(/"[^"]*"|\S+/g)?.map((w) => w.replace(/^"|"$/g, "")) ?? [];
    if (m[1].toLowerCase() === "include") includes.push(...words);
    else hosts.push(...words.filter((w) => !/[*?!]/.test(w) && HOST.test(w)));
  }
  return { hosts: [...new Set(hosts)], includes };
}

/** `wsl.exe --list --quiet`, which prints UTF-16. Docker's own distributions aren't for people. */
export function wslDistros(out: Uint8Array): string[] {
  const text = new TextDecoder(out.length > 1 && out[1] === 0 ? "utf-16le" : "utf-8").decode(out);
  return text.split(/\r?\n/).map((l) => l.replace(/\0|\ufeff/g, "").trim()).filter((l) => DISTRO.test(l) && !/^docker-desktop/.test(l));
}
