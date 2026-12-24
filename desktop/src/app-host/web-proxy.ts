/**
 * The way out for websites in the native app's browser (docs/operations/security.md#the-built-in-browser). A system web
 * view has no hook that sees every request before it leaves, as Electron's has, so its pages are given this proxy and
 * no other way out. It refuses what `requestAllowed` refuses and more: a proxy can't see which page a request is from,
 * so nothing on a website reaches the local network either, not even as a page of its own.
 *
 * - A name is looked up here, once, and the connection goes to the address that was judged: a server that changes its
 *   answer in between (DNS rebinding) gains nothing.
 * - It asks for a password made at each start. Commands in the sandbox may reach this computer's own ports with the
 *   network off (`seatbeltProfile`), and without one this would be their way to the internet.
 * - It reads and keeps nothing: encrypted pages pass through as they are, and no address is logged.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";

import { nearest, reachOfHost, reachOfIp } from "../code/browser-web-rules.js";

export interface WebProxy {
  host: "127.0.0.1";
  port: number;
  user: string;
  password: string;
  /** Ends every connection too. */
  close: () => Promise<void>;
}

interface Options {
  /** Every address of a name; the system's own lookup when left out. */
  lookup?: (host: string) => Promise<string[]>;
  /** The company's proxy for a host (docs/operations/corporate-networks.md), or null to go straight there. */
  upstream?: (host: string) => URL | null;
  /** How long a server may take to answer a connection. */
  timeoutMs?: number;
}

/** A refusal, with the status the web view is told. */
class Refused extends Error {
  constructor(readonly status: 403 | 502 | 504) {
    super(http.STATUS_CODES[status]);
  }
}

const everyAddress = async (host: string) => (await dns.lookup(host, { all: true })).map((a) => a.address);
const bare = (host: string) => host.replace(/^\[|\]$/g, "");

/** `host:port` of a CONNECT, or null when it isn't exactly that. */
function target(raw: string | undefined): { host: string; port: number } | null {
  const m = /^(\[[0-9a-f:.]+\]|[^\s:/?#@[\]\\]+):(\d{1,5})$/i.exec(raw ?? "");
  const port = Number(m?.[2]);
  return m && port > 0 && port < 65536 ? { host: bare(m[1]), port } : null;
}

export async function startWebProxy({ lookup = everyAddress, upstream = () => null, timeoutMs = 30_000 }: Options = {}): Promise<WebProxy> {
  const user = "neuralgtr";
  const password = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`);
  const known = (req: http.IncomingMessage) => {
    const given = Buffer.from(req.headers["proxy-authorization"] ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  /** Where a connection for `host` may go: one of its addresses, all of which are on the internet. */
  async function place(host: string): Promise<string | null> {
    const byName = reachOfHost(host);
    if (byName && byName !== "public") throw new Refused(403);
    if (byName) return host;
    const all = await lookup(host).catch(() => []);
    if (nearest(all.map(reachOfIp)) !== "public") throw new Refused(403);
    return all[0] ?? null;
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
      const failed = (status: 502 | 504) => {
        s.destroy();
        fail(new Refused(status));
      };
      s.setTimeout(timeoutMs, () => failed(504));
      s.once("error", () => failed(502));
      s.once(event, () => {
        s.setTimeout(0);
        done(s);
      });
    });

  /** A connection to `host`, straight or through the company's proxy. */
  async function reach(host: string, port: number): Promise<net.Socket> {
    const address = await place(host);
    const via = upstream(host);
    if (!via) {
      if (!address) throw new Refused(502);
      return made(net.connect({ host: address, port }), "connect");
    }
    // The company's proxy looks names up itself, so one that is unknown here is still its to answer.
    const secure = via.protocol === "https:";
    const to = { host: bare(via.hostname), port: Number(via.port) || (secure ? 443 : 80) };
    const socket = secure ? await made(tls.connect({ ...to, servername: net.isIP(to.host) ? undefined : to.host }), "secureConnect") : await made(net.connect(to), "connect");
    const authority = `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;
    const pass = via.username ? { "Proxy-Authorization": `Basic ${Buffer.from(`${decodeURIComponent(via.username)}:${decodeURIComponent(via.password)}`).toString("base64")}` } : {};
    return new Promise((done, fail) => {
      const asked = http.request({ method: "CONNECT", path: authority, headers: { Host: authority, ...pass }, createConnection: () => socket, timeout: timeoutMs });
      const failed = (status: 502 | 504) => {
        socket.destroy();
        fail(new Refused(status));
      };
      asked.once("connect", (res, s, head) => {
        if (res.statusCode !== 200) return failed(502);
        if (head.length) s.unshift(head);
        done(s as net.Socket);
      });
      asked.once("response", () => failed(502));
      asked.once("timeout", () => failed(504));
      asked.once("error", () => failed(502));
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
    if (url?.protocol !== "http:" || url.username || url.password) return no(400);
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
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        for (const s of open) s.destroy();
      }),
  };
}
