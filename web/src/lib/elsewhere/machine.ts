/**
 * The connection to another computer's Code (docs/product/remote.md#projects-over-ssh-and-in-wsl;
 * web/AGENTS.md#lifecycles-are-state-machines): look at the computer, ask before installing anything there, install,
 * and work; a dropped connection is tried again by itself, since the agent keeps working on the other side. Pure:
 * desktop/src/code/elsewhere.ts drives it, and the page shows it.
 */

/** Why it didn't work, for the page's words. */
export type Trouble =
  /** ssh doesn't know this computer's key yet, or it isn't the one it knows. Only the user can decide, in a terminal. */
  | "host-key"
  | "host-key-changed"
  /** ssh would have to ask for a password or passphrase, or was refused. */
  | "sign-in"
  | "unreachable"
  | "no-node"
  | "old-node"
  /** Not macOS or Linux on the other side. */
  | "unsupported"
  /** `ssh` or `wsl.exe` isn't on this computer. */
  | "no-program"
  | "install"
  | "stopped"
  | "other";

/** What is on the other computer, and what would be put there. */
export interface Plan {
  platform: "darwin" | "linux";
  arch: string;
  node: string;
  /** The folder NeuralGTR's file goes in. */
  dir: string;
  /** Bytes sent. */
  size: number;
  version: string;
}

export type LinkState =
  | { status: "idle"; attempt: number }
  | { status: "looking"; attempt: number }
  | { status: "asking"; attempt: number; plan: Plan }
  | { status: "installing"; attempt: number; plan: Plan; sent: number }
  | { status: "starting"; attempt: number }
  /** `link` numbers the connections: a new one is a new stream of messages. */
  | { status: "live"; attempt: number; link: number }
  /** Was live. `wait`: how long until it is tried again; 0 while trying. */
  | { status: "lost"; attempt: number; tries: number; wait: number; trouble: Trouble; detail: string }
  | { status: "failed"; attempt: number; trouble: Trouble; detail: string }
  | { status: "closed"; attempt: number };

export type LinkEvent =
  | { type: "open" }
  | { type: "found"; attempt: number; plan: Plan; installed: boolean }
  | { type: "install" }
  | { type: "sent"; attempt: number; bytes: number }
  | { type: "installed"; attempt: number }
  | { type: "up"; attempt: number }
  | { type: "ended"; attempt: number; trouble: Trouble; detail: string }
  | { type: "again" }
  | { type: "retry" }
  | { type: "close" };

export type LinkEffect =
  /** Start `ssh` or `wsl.exe` and look. */
  | { type: "start"; attempt: number }
  | { type: "send-install"; attempt: number }
  | { type: "run"; attempt: number }
  | { type: "wait"; ms: number }
  | { type: "stop" };

export const startLink = (): LinkState => ({ status: "idle", attempt: 0 });

const FIRST_WAIT = 1000;
const MAX_WAIT = 30_000;
/** Trying again can't fix these: someone has to do something first. */
const FINAL: ReadonlySet<Trouble> = new Set(["host-key", "host-key-changed", "no-node", "old-node", "unsupported", "no-program", "install"]);

/** The other computer's Code is (or was a moment ago) on screen: the workspace stays. */
export const working = (s: LinkState): boolean => s.status === "live" || s.status === "lost";

export function link(s: LinkState, ev: LinkEvent, was: { live: boolean; links: number; tries: number }): { state: LinkState; effects: LinkEffect[]; was: typeof was } {
  const same = { state: s, effects: [], was };
  if ("attempt" in ev && ev.attempt !== s.attempt) return same;
  if (s.status === "closed") return same;
  const attempt = s.attempt + 1;
  switch (ev.type) {
    case "open":
      return s.status === "idle" ? { state: { status: "looking", attempt }, effects: [{ type: "start", attempt }], was } : same;
    case "found":
      if (s.status !== "looking" && s.status !== "lost") return same;
      if (ev.installed) return { state: s.status === "lost" ? s : { status: "starting", attempt: s.attempt }, effects: [{ type: "run", attempt: s.attempt }], was };
      // Asked again after a drop too: it was there a moment ago, so something removed or changed it.
      return { state: { status: "asking", attempt: s.attempt, plan: ev.plan }, effects: [], was };
    case "install":
      return s.status === "asking" ? { state: { status: "installing", attempt: s.attempt, plan: s.plan, sent: 0 }, effects: [{ type: "send-install", attempt: s.attempt }], was } : same;
    case "sent":
      return s.status === "installing" && ev.bytes > s.sent ? { state: { ...s, sent: Math.min(ev.bytes, s.plan.size) }, effects: [], was } : same;
    case "installed":
      return s.status === "installing" ? { state: { status: "starting", attempt: s.attempt }, effects: [{ type: "run", attempt: s.attempt }], was } : same;
    case "up":
      return s.status === "starting" || s.status === "lost" ? { state: { status: "live", attempt: s.attempt, link: was.links + 1 }, effects: [], was: { live: true, links: was.links + 1, tries: 0 } } : same;
    case "ended": {
      if (s.status === "idle" || s.status === "failed") return same;
      if (!was.live || FINAL.has(ev.trouble)) return { state: { status: "failed", attempt, trouble: ev.trouble, detail: ev.detail }, effects: [{ type: "stop" }], was };
      const wait = Math.min(FIRST_WAIT * 2 ** was.tries, MAX_WAIT);
      const tries = was.tries + 1;
      return { state: { status: "lost", attempt, tries, wait, trouble: ev.trouble, detail: ev.detail }, effects: [{ type: "stop" }, { type: "wait", ms: wait }], was: { ...was, tries } };
    }
    case "again":
      return s.status === "lost" && s.wait > 0 ? { state: { ...s, attempt, wait: 0 }, effects: [{ type: "start", attempt }], was } : same;
    case "retry":
      if (s.status === "failed") return { state: { status: "looking", attempt }, effects: [{ type: "start", attempt }], was: { ...was, live: false, tries: 0 } };
      return s.status === "lost" && s.wait > 0 ? { state: { ...s, attempt, wait: 0 }, effects: [{ type: "start", attempt }], was } : same;
    case "close":
      return { state: { status: "closed", attempt }, effects: [{ type: "stop" }], was };
  }
}

/** What `ssh` or `wsl.exe` said as it ended, as a reason. `code` null: killed. */
export function troubleFrom(stderr: string, code: number | null): Trouble {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|host key .*has changed/i.test(stderr)) return "host-key-changed";
  if (/Host key verification failed|No .* host key is known/i.test(stderr)) return "host-key";
  if (/Permission denied|Too many authentication failures|no more authentication methods|passphrase/i.test(stderr)) return "sign-in";
  if (/Could not resolve|timed out|Connection refused|No route to host|Network is unreachable|Connection closed|Connection reset|not responding|There is no distribution/i.test(stderr)) return "unreachable";
  if (code === 127 || /command not found|is not recognized|No such file or directory/i.test(stderr)) return "unsupported";
  return code === 255 ? "unreachable" : "other";
}
