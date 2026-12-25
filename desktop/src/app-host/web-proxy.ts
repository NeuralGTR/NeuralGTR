/**
 * The way out for websites in the native app's browser (docs/operations/security.md#websites-in-the-native-app). A system web
 * view has no hook that sees every request before it leaves, as Electron's has, so its pages are given this proxy and
 * no other way out. It refuses what `requestAllowed` refuses and more: a proxy can't see which page a request is from,
 * so nothing on a website reaches the local network either, not even as a page of its own. With IPv6 this computer and
 * its neighbours have public addresses, which a site learns from the visit itself, so the networks it is on count too.
 *
 * - A name is looked up here, once, and the connection goes to the address that was judged: a server that changes its
 *   answer in between (DNS rebinding) gains nothing.
 * - It asks for a password made at each start. Commands in the sandbox may reach this computer's own ports with the
 *   network off (`seatbeltProfile`), and without one this would be their way to the internet.
 * - The user's own pages in the browser engine have one of their own (`own`, docs/product/desktop-core.md#the-browser-engine), as
 *   the engine has no other way out: it reaches what they reach in Electron, which is everything, and gives out the project's files.
 *   Websites never get that one.
 * - It reads and keeps nothing: encrypted pages pass through as they are, and no address is logged.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import dns from "node:dns/promises";
import type { ReadStream } from "node:fs";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";

import { reachOfAddress, reachOfName } from "../code/browser-reach.js";
import { nearest } from "../code/browser-web-rules.js";

export interface WebProxy {
  host: "127.0.0.1";
  port: number;
  user: string;
  password: string;
  /** It refused this host a moment ago, for being on this computer or its network. */
  refused: (host: string) => boolean;
  /** Why it couldn't reach the server of this address a moment ago, or null when it did. */
  failed: (url: string) => Why | null;
  /** Ends every connection too. */
  close: () => Promise<void>;
}

/** `near`: on this computer or its network, where websites don't go. The rest are `CODES` in web-view.ts. */
export type Why = "near" | "name" | "refused" | "late";

interface Options {
  /** For the user's own pages. Gives a file of the project for a host that is made up for it, or undefined for any other host. */
  own?: (host: string, path: string) => Promise<{ kind: string; size: number; bytes: ReadStream } | null> | undefined;
  /** Every address of a name; the system's own lookup when left out. */
  lookup?: (host: string) => Promise<string[]>;
  /** The company's proxy for a host (docs/operations/corporate-networks.md), or null to go straight there. */
  upstream?: (host: string) => URL | null | Promise<URL | null>;
  /** How long a server may take to answer a connection. */
  timeoutMs?: number;
}

/** A refusal, with the status the web view is told. */
class Refused extends Error {
  readonly status: 403 | 502 | 504;
  readonly why: Why;
  constructor(why: Why) {
    const status = why === "near" ? 403 : why === "late" ? 504 : 502;
    super(http.STATUS_CODES[status]);
    this.status = status;
    this.why = why;
  }
}

const everyAddress = async (host: string) => (await dns.lookup(host, { all: true })).map((a) => a.address);
/** No empty part in it but the last: `localhost..` is nobody's name, and a resolver may still make something of it. */
const named = (host: string) => net.isIP(host) > 0 || /^[^.]+(\.[^.]+)*\.?$/.test(host);
const bare = (host: string) => host.replace(/^\[|\]$/g, "");

/** How many names are looked up at once, and how long one may take: the host's own requests share the system's few threads for it. */
const LOOKUPS = 2;
const LOOKUP_MS = 10_000;
/** How long an answer is used again. What is kept are the addresses that are judged, each time anew. */
const KEPT_MS = 5000;

/** `find`, a few at a time and never for longer than it may take. A name that has no answer has no addresses. */
function lookups(find: (host: string) => Promise<string[]>): (host: string) => Promise<string[]> {
  const kept = new Map<string, { at: number; all: Promise<string[]> }>();
  const waiting: (() => void)[] = [];
  let running = 0;
  const next = () => {
    if (running < LOOKUPS) waiting.shift()?.();
  };
  const look = (host: string) =>
    new Promise<string[]>((done) => {
      let given = false;
      const late = setTimeout(() => ((given = true), done([])), LOOKUP_MS);
      waiting.push(() => {
        if (given) return next();
        running++;
        void find(host)
          .catch(() => [])
          .then((all) => {
            clearTimeout(late);
            running--;
            done(all);
            next();
          });
      });
      next();
    });
  return (host) => {
    const old = kept.get(host);
    if (old && Date.now() - old.at < KEPT_MS) return old.all;
    if (kept.size > 500) kept.clear();
    const all = look(host);
    kept.set(host, { at: Date.now(), all });
    return all;
  };
}

/** `host:port` of a CONNECT, or null when it isn't exactly that. The host is written as a browser writes it, so what is judged is what is meant. */
function target(raw: string | undefined): { host: string; port: number } | null {
  const m = /^(\[[0-9a-f:.]+\]|[^\s:/?#@[\]\\]+):(\d{1,5})$/i.exec(raw ?? "");
  const port = Number(m?.[2]);
  if (!m || !(port > 0 && port < 65536) || !URL.canParse(`http://${m[1]}/`)) return null;
  const host = bare(new URL(`http://${m[1]}/`).hostname);
  return named(host) ? { host, port } : null;
}

export async function startWebProxy({ own, lookup = everyAddress, upstream = () => null, timeoutMs = 30_000 }: Options = {}): Promise<WebProxy> {
  const user = "neuralgtr";
  const password = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`);
  const known = (req: http.IncomingMessage) => {
    const given = Buffer.from(req.headers["proxy-authorization"] ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  /** The hosts that were refused last, for a word to the user. */
  const near = new Set<string>();
  const refuse = (host: string) => {
    near.delete(host);
    near.add(host);
    if (near.size > 200) near.delete(near.values().next().value!);
    return new Refused("near");
  };

  const find = lookups(lookup);
  /** Where a connection for `host` may go: its addresses, all of which are on the internet. None when nobody knows the name. */
  async function place(host: string): Promise<string[]> {
    const byName = reachOfName(host);
    if (own) {
      if (net.isIP(host)) return [host];
      // Never asked of anyone: this name is this computer's, whatever a resolver says.
      return /(^|\.)localhost\.?$/i.test(host) ? ["127.0.0.1", "::1"] : find(host);
    }
    if (byName && byName !== "public") throw refuse(host);
    if (byName) return [host];
    const all = await find(host);
    if (nearest(all.map(reachOfAddress)) !== "public") throw refuse(host);
    near.delete(host);
    return all;
  }

  const open = new Set<Duplex>();
  const keep = <S extends Duplex>(s: S): S => {
    open.add(s);
    s.once("close", () => open.delete(s));
    return s;
  };

  /** A connection that is made, or a refusal; it never hangs. */
  const made = (s: net.Socket, event: "connect" | "secureConnect") =>
    new Promise<net.Socket>((done, fail) => {
      keep(s);
      const failed = (why: Why) => {
        s.destroy();
        fail(new Refused(why));
      };
      s.setTimeout(timeoutMs, () => failed("late"));
      s.once("error", () => failed("refused"));
      s.once(event, () => {
        s.setTimeout(0);
        done(s);
      });
    });

  /** The servers that couldn't be reached last, and why. */
  const missed = new Map<string, Why>();
  const serverAt = (host: string, port: number) => `${bare(host).toLowerCase()}:${port}`;
  /** A connection to `host`, and what became of it, for a word to the user. */
  async function reach(host: string, port: number): Promise<net.Socket> {
    const at = serverAt(host, port);
    missed.delete(at);
    try {
      return await connected(host, port);
    } catch (e) {
      missed.set(at, e instanceof Refused ? e.why : "refused");
      if (missed.size > 200) missed.delete(missed.keys().next().value!);
      throw e;
    }
  }

  /** Straight or through the company's proxy. */
  async function connected(host: string, port: number): Promise<net.Socket> {
    const all = await place(host);
    // Only the user's own pages come here with a host of this computer.
    const via = nearest(all.map(reachOfAddress)) === "loopback" ? null : await upstream(host);
    if (!via) {
      if (!all.length) throw new Refused("name");
      // The addresses that were judged and no others, one after the other where the first doesn't answer.
      const judged = all.map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
      return made(net.connect({ host: "judged.invalid", port, autoSelectFamily: true, lookup: (_host, _options, done) => done(null, judged) }), "connect");
    }
    // The company's proxy looks names up itself, so one that is unknown here is still its to answer.
    const secure = via.protocol === "https:";
    const to = { host: bare(via.hostname), port: Number(via.port) || (secure ? 443 : 80) };
    const socket = secure ? await made(tls.connect({ ...to, servername: net.isIP(to.host) ? undefined : to.host }), "secureConnect") : await made(net.connect(to), "connect");
    const authority = `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
    const pass = via.username ? { "Proxy-Authorization": `Basic ${Buffer.from(`${decodeURIComponent(via.username)}:${decodeURIComponent(via.password)}`).toString("base64")}` } : {};
    return new Promise((done, fail) => {
      const asked = http.request({ method: "CONNECT", path: authority, headers: { Host: authority, ...pass }, createConnection: () => socket, timeout: timeoutMs });
      const failed = (why: Why) => {
        socket.destroy();
        fail(new Refused(why));
      };
      asked.once("connect", (res, s, head) => {
        if (res.statusCode !== 200) return failed("refused");
        if (head.length) s.unshift(head);
        done(s as net.Socket);
      });
      asked.once("response", () => failed("refused"));
      asked.once("timeout", () => failed("late"));
      asked.once("error", () => failed("refused"));
      asked.end();
    });
  }

  const status = (e: unknown) => (e instanceof Refused ? e.status : 502);
  const server = http.createServer(async (req, res) => {
    const no = (code: number, headers: http.OutgoingHttpHeaders = {}) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(code, { "Content-Length": 0, Connection: "close", ...headers }).end();
    };
    if (!known(req)) return no(407, { "Proxy-Authenticate": 'Basic realm="NeuralGTR"' });
    const url = URL.canParse(req.url ?? "") ? new URL(req.url!) : null;
    if (url?.protocol !== "http:" || url.username || url.password || !named(bare(url.hostname))) return no(400);
    const file = own?.(url.hostname, url.pathname);
    if (file) {
      if (req.method !== "GET" && req.method !== "HEAD") return no(405);
      const f = await file.catch(() => null);
      if (!f) return no(404);
      f.bytes.once("error", () => res.destroy());
      res.once("close", () => f.bytes.destroy());
      // Another site's page can't have it, and nothing is kept of it or taken for something else.
      res.writeHead(200, { "Content-Type": f.kind, "Content-Length": f.size, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "same-origin" });
      if (req.method === "HEAD" || !f.size) return void (f.bytes.destroy(), res.end());
      return void f.bytes.pipe(res);
    }
    let socket: net.Socket;
    try {
      socket = await reach(bare(url.hostname), Number(url.port) || 80);
    } catch (e) {
      return no(status(e));
    }
    if (res.destroyed) return void socket.destroy();
    // What is between the web view and this proxy isn't the site's to see.
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith("proxy-")));
    const asked = http.request({ method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host, connection: "close" }, createConnection: () => socket });
    asked.once("response", (answer) => {
      // Only this proxy may ask for its password, or say how the web view's connection to it goes on.
      if (answer.statusCode === 407) return no(502);
      const own = (name: string) => /^(connection|keep-alive|proxy-.*)$/i.test(name);
      const raw = answer.rawHeaders;
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, raw.filter((_, i) => !own(raw[i - (i % 2)])));
      answer.pipe(res);
      answer.once("error", () => res.destroy());
    });
    asked.once("error", () => no(502));
    res.once("close", () => socket.destroy());
    req.pipe(asked);
  });
  server.on("connection", keep);
  server.on("clientError", (_e, socket) => socket.destroy());
  // An encrypted page, and every WebSocket.
  server.on("connect", async (req: http.IncomingMessage, client: Duplex, head: Buffer) => {
    client.on("error", () => client.destroy());
    const no = (code: number, more = "") => client.end(`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\n${more}Content-Length: 0\r\nConnection: close\r\n\r\n`);
    if (!known(req)) return no(407, 'Proxy-Authenticate: Basic realm="NeuralGTR"\r\n');
    const to = target(req.url);
    if (!to) return no(400);
    let socket: net.Socket;
    try {
      socket = await reach(to.host, to.port);
    } catch (e) {
      return no(status(e));
    }
    if (client.destroyed) return void socket.destroy();
    socket.on("error", () => client.destroy());
    socket.once("close", () => client.destroy());
    client.once("close", () => socket.destroy());
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) socket.write(head);
    socket.pipe(client);
    client.pipe(socket);
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  return {
    host: "127.0.0.1",
    port: (server.address() as net.AddressInfo).port,
    user,
    password,
    refused: (host) => near.has(bare(host)),
    failed: (raw) => {
      if (!URL.canParse(raw)) return null;
      const url = new URL(raw);
      return missed.get(serverAt(url.hostname, Number(url.port) || (url.protocol === "https:" ? 443 : 80))) ?? null;
    },
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        for (const s of open) s.destroy();
      }),
  };
}
