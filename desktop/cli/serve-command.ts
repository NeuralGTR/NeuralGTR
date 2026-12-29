/**
 * `ngtr serve` in the terminal (docs/product/remote.md#a-server-ngtr-serve): what it prints, the questions it asks there, and its small
 * commands (`code`, `browsers`, `remove`, `key`). The server itself is cli/serve.ts.
 *
 * What the desktop app asks in a native dialog (a plugin, a project's MCP servers) is asked in this terminal, never on
 * the page; with nobody at a terminal it is refused.
 */

import { isIP } from "node:net";
import os from "node:os";
import readline from "node:readline";

import type { AgentHost } from "@/lib/agent/host";
import { fullAccess } from "@/lib/pairing/full-access";
import { SERVE_GATE } from "@/lib/pairing/serve-token";

import { translator } from "../src/i18n.js";
import type { AskPlugin } from "../src/code/local-calls.js";
import { sandboxAvailable } from "../src/code/tools.js";
import { ngtrLocale } from "./language.js";
import { asCodeProject, type Folders } from "./projects.js";
import { isLoopback, serve, type Serving } from "./serve.js";
import { serveAccess } from "./serve-access.js";
import { plain, serveScreen } from "./serve-screen.js";

const say = translator("ngtr.serveWeb", ngtrLocale);

/** The port `ngtr serve` listens on unless told otherwise. */
export const SERVE_PORT = 4790;

export interface ServeFlags {
  /** As typed; empty when not given. */
  port: string;
  address: string;
  allowNetwork: boolean;
  publicUrl: string;
}

/** Where to listen, checked; throws what is wrong with it. Beyond loopback needs the second flag. */
export function listenOn(f: ServeFlags): { address: string; port: number; publicUrl: string | null } {
  const port = f.port ? Number(f.port) : SERVE_PORT;
  if (!/^\d*$/.test(f.port) || port > 65535) throw new Error(say("badPort"));
  const address = f.address === "localhost" || !f.address ? "127.0.0.1" : f.address.replace(/^\[(.*)\]$/, "$1");
  if (!isIP(address)) throw new Error(say("badAddress", { address: f.address }));
  if (!isLoopback(address) && !f.allowNetwork) throw new Error(say("needsAllowNetwork", { address }));
  const u = f.publicUrl ? URL.parse(f.publicUrl) : null;
  if (f.publicUrl && (!u || u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || u.search || u.hash)) throw new Error(say("badPublicUrl"));
  return { address, port, publicUrl: u?.origin ?? null };
}

/** Questions in the terminal, one at a time (`show` gets the one being asked); a line typed while none is asked goes to `onLine`. */
export function terminalAsker(input: NodeJS.ReadableStream, show: (question: string | null) => void, onLine: () => void) {
  const waiting: { text: string; answer: (line: string) => void }[] = [];
  const rl = readline.createInterface({ input });
  const next = () => show(waiting[0]?.text ?? null);
  rl.on("line", (line) => {
    const q = waiting.shift();
    if (!q) return onLine();
    q.answer(line);
    next();
  });
  // The terminal went away: nobody is there to say yes.
  rl.on("close", () => waiting.splice(0).forEach((q) => q.answer("")));
  return {
    confirm: (text: string) =>
      new Promise<boolean>((resolve) => {
        waiting.push({ text: `${plain(text)}\n${say("yesNo")} `, answer: (l) => resolve(/^y(es)?$/i.test(l.trim())) });
        if (waiting.length === 1) next();
      }),
    close: () => rl.close(),
  };
}

export interface ServeAsk {
  plugin: AskPlugin | null;
  confirm: ((question: string) => Promise<boolean>) | null;
}

/** `ngtr serve code|browsers|remove|key`: on the access file alone, so they work with a server running or not. */
export function serveSubcommand(dir: string, args: string[], write: (s: string) => void): number | null {
  const access = serveAccess(dir);
  const [verb, ...rest] = args;
  if (verb === "key" && !rest.length) {
    write(`${access.key()}\n`);
    return 0;
  }
  if (verb === "code" && !rest.length) {
    const { code, expiresAt } = access.newCode();
    write(`${say("newCode", { code, time: new Date(expiresAt).toLocaleTimeString(ngtrLocale(), { hour: "2-digit", minute: "2-digit" }) })}\n`);
    return 0;
  }
  if (verb === "browsers" && !rest.length) {
    const list = access.browsers();
    const day = (at: number) => new Date(at).toLocaleDateString(ngtrLocale());
    write(list.length ? list.map((b) => `${say("browser", { name: b.name, added: day(b.createdAt), seen: day(b.seenAt) })}\n`).join("") : `${say("noBrowsers")}\n`);
    return 0;
  }
  if (verb === "remove" && rest.length) {
    const name = rest.join(" ");
    const found = access.browsers().filter((b) => b.name.toLowerCase() === name.toLowerCase() || b.id === name);
    for (const b of found) access.remove(b.id);
    write(`${found.length ? say("removed", { name }) : say("noBrowser", { name })}\n`);
    return found.length ? 0 : 1;
  }
  return null;
}

export async function runServe(o: {
  dir: string;
  host: AgentHost;
  folders: Folders;
  ask: ServeAsk;
  flags: ServeFlags;
  /** A new key, and every browser put out, before starting (`--new-key`). */
  fresh: boolean;
  sandbox: boolean;
  web: string;
  version: string;
  models: () => Promise<unknown>;
}): Promise<void> {
  const at = listenOn(o.flags);
  const access = serveAccess(o.dir);
  if (o.fresh) access.reset();
  access.key();
  await o.host.load();
  const remote = async (channel: string, arg?: unknown): Promise<unknown> => {
    if (channel === "code:projects") return o.folders.list().map(asCodeProject);
    if (channel === "code:info") return { sandbox: o.sandbox && sandboxAvailable(), platform: process.platform };
    if (channel === "code:models") return o.models();
    return o.folders.call(channel, arg);
  };
  const terminal = process.stdin.isTTY && process.stderr.isTTY;
  const write = (t: string) => void process.stderr.write(t);
  let code: { code: string; expiresAt: number } | null = null;
  let notice = "";
  let question: string | null = null;
  let last = "";
  let base = "";
  let serving: Serving | null = null;

  const screen = () => {
    const online = serving?.online() ?? [];
    const ids = new Set(online.map((c) => (c.kind === "browser" ? c.id : null)));
    return serveScreen(
      {
        version: `v${o.version}`,
        url: base,
        folders: o.folders.list().map((f) => f.root),
        code: code && { ...code, link: `${base}${SERVE_GATE}#code=${code.code}` },
        browsers: access.browsers().map((b) => ({ name: b.name, seenAt: b.seenAt, online: ids.has(b.id) })),
        programs: online.filter((c) => c.kind === "key").length,
        exposed: !isLoopback(at.address) && !at.publicUrl,
        interactive: terminal,
      },
      terminal && !process.env.NO_COLOR,
    );
  };
  const draw = () => {
    if (!terminal || !serving) return;
    // Used here or in another terminal, replaced by a newer one, or too old: it lets nobody in.
    let now: string;
    try {
      if (code && !access.waiting(code.code)) code = null;
      now = `${screen()}${notice && `\n  ${notice}\n`}${question ? `\n${question}` : ""}`;
    } catch (e) {
      // The access file is damaged, so nobody gets in: say why.
      now = `${e instanceof Error ? e.message : String(e)}\n`;
    }
    if (now === last) return;
    last = now;
    write(`\u001b[2J\u001b[3J\u001b[H\n${now}`);
  };

  serving = await serve({
    host: o.host,
    access,
    may: fullAccess(o.host, remote, (id) => o.folders.get(id) !== null),
    web: o.web,
    ...at,
    name: os.hostname(),
    version: o.version,
    onPaired: (name) => {
      notice = say("paired", { name: plain(name) });
      if (!terminal) write(`${notice}\n`);
      draw();
    },
    onPresence: () => draw(),
  }).catch((e: NodeJS.ErrnoException) => {
    throw e.code === "EADDRINUSE" ? new Error(say("portTaken", { port: at.port })) : e;
  });
  const shown = at.address === "0.0.0.0" || at.address === "::" ? "127.0.0.1" : isIP(at.address) === 6 ? `[${at.address}]` : at.address;
  base = at.publicUrl ?? `http://${shown}:${serving.port}`;
  code = access.newCode();
  if (!terminal) write(`\n${screen()}\n`);
  draw();
  // Codes run out and browsers are removed from other terminals without a word to this one.
  const tick = setInterval(draw, 2000);

  const asker = terminal
    ? terminalAsker(
        process.stdin,
        (q) => {
          question = q;
          draw();
        },
        () => {
          code = access.newCode();
          notice = "";
          last = "";
          draw();
        },
      )
    : null;
  if (asker) {
    o.ask.plugin = (q) => asker.confirm(`${say("pluginTitle", { name: q.name, dir: q.dir })}\n${q.summary}`);
    o.ask.confirm = (q) => asker.confirm(`${say("mcpTitle")}\n${q}`);
  }
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  clearInterval(tick);
  asker?.close();
  await serving.close();
}
