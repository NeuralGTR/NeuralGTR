/**
 * `ngtr serve` (docs/product/remote.md#a-server-ngtr-serve): the agent host on a computer without a window, with the
 * web app's Code view in front of it. One port answers three things:
 *
 * - the Code page and its files, fetched from the NeuralGTR server ngtr uses. Only the page and static files, with no
 *   cookie, key or session sent along; every other page is a link to that server, and none of its API is reachable here;
 * - `/api/serve/*`: a one-time code traded for a browser's token (cli/serve-access.ts);
 * - a WebSocket with `agent-protocol/v1`, limited to what a paired device with full access may do
 *   (web/src/lib/pairing/full-access.ts).
 *
 * Whoever gets in can run commands on this computer, so it fails closed: loopback unless told otherwise, a `Host` this
 * server is known by (a web page can't point its own name here: DNS rebinding), an `Origin` of its own (another site's
 * page can't connect), and a secret on everything that says or does something.
 */

import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP, type AddressInfo } from "node:net";
import os from "node:os";
import type { Duplex } from "node:stream";

import { WebSocketServer, type WebSocket } from "ws";

import { PROTOCOL } from "@/lib/agent/protocol";
import { MAX_MESSAGE, serveHost, type ServeOptions as HostAccess } from "@/lib/agent/wire";
import type { AgentHost } from "@/lib/agent/host";
import { LOCALE_COOKIE } from "@/lib/i18n/locale";
import { SERVE_PAIR, SERVE_SESSION, SERVE_SOCKET, SERVE_SUBPROTOCOL, tokenFrom, type RemoteOffer, type ServeHello, type ServeSession } from "@/lib/pairing/serve-protocol";
import { GATE_OPEN, SERVE_GATE } from "@/lib/pairing/serve-token";
import { isAsset } from "@/lib/surface";

import type { Caller, ServeAccess } from "./serve-access.js";

export interface ServeOptions {
  host: AgentHost;
  access: ServeAccess;
  /** What a client may see and do (web/src/lib/pairing/full-access.ts). */
  may: HostAccess;
  /** The NeuralGTR server the page comes from. */
  web: string;
  /** Where to listen. Anything but loopback is the caller's decision, made with a flag of its own. */
  address: string;
  port: number;
  /** The address people open when a proxy with HTTPS is in front (`--public-url`). */
  publicUrl: string | null;
  name: string;
  version: string;
  onPaired: (name: string) => void;
  /** Someone connected or left. */
  onPresence: () => void;
}

export interface Serving {
  port: number;
  /** Who is connected right now, once per connection. */
  online(): Caller[];
  close(): Promise<void>;
}

const MAX_SOCKETS = 32;
const PING_MS = 30_000;
/** A client that stopped reading: dropped, and it catches up when it connects again. */
const MAX_BEHIND = 2 * MAX_MESSAGE;
const MAX_BODY = 4096;
/** The pages served: Code, and the one that lets a browser in (web/src/lib/pairing/serve-token.ts). */
const PAGES = ["/app/code", SERVE_GATE];
/** What the page's own requests need of the browser's headers. Never a cookie, except the language it chose. */
const FORWARD = ["accept", "accept-language", "if-none-match", "if-modified-since", "range", "rsc", "next-url", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch"];
/** Taken off the server's answers: they belong to its own address, or to the body as it was sent before unpacking. */
const DROP = new Set(["set-cookie", "strict-transport-security", "alt-svc", "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "clear-site-data", "access-control-allow-origin", "access-control-allow-credentials"]);

export const isLoopback = (address: string) => address === "localhost" || address === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address);
const bracket = (ip: string) => (isIP(ip) === 6 ? `[${ip}]` : ip);

/** The `Host` values this server answers to on its own port: this computer's addresses, never just any name that reaches it. */
export function knownHosts(address: string, port: number): Set<string> {
  const names = ["127.0.0.1", "localhost", "[::1]"];
  if (!isLoopback(address)) {
    // Listening everywhere: any address of this computer. A name still has to be given with --public-url.
    const every = address === "0.0.0.0" || address === "::";
    names.push(...(every ? Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).map((i) => bracket(i.address.split("%")[0]))) : [bracket(address)]));
  }
  const hosts = new Set(names.map((n) => `${n}:${port}`.toLowerCase()));
  if (port === 80) for (const n of names) hosts.add(n.toLowerCase());
  return hosts;
}

export async function serve(o: ServeOptions): Promise<Serving> {
  const instance = randomUUID();
  let port = o.port;
  const web = new URL(o.web).origin;
  const publicOrigin = o.publicUrl ? new URL(o.publicUrl).origin : null;
  const publicHost = o.publicUrl ? new URL(o.publicUrl).host : null;

  /** Refused before anything else is looked at: a request for another name, or from another site's page. */
  const known = (req: IncomingMessage): boolean => {
    const hosts = knownHosts(o.address, port);
    const host = (req.headers.host ?? "").toLowerCase();
    if (!hosts.has(host) && host !== publicHost) return false;
    const origin = req.headers.origin?.toLowerCase();
    return origin === undefined || origin === publicOrigin || (origin.startsWith("http://") && hosts.has(origin.slice("http://".length)));
  };
  /** An unreadable access file lets nobody in. */
  const who = (token: string | null): Caller | null => {
    try {
      return o.access.check(token);
    } catch {
      return null;
    }
  };
  const bearer = (req: IncomingMessage) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? null;

  const sockets = new Set<{ ws: WebSocket; token: string; caller: Caller; alive: boolean }>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: false, handleProtocols: () => SERVE_SUBPROTOCOL });

  const upgrade = (req: IncomingMessage, sock: Duplex, head: Buffer) => {
    sock.on("error", () => sock.destroy());
    const refuse = (status: string) => sock.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (!known(req)) return refuse("403 Forbidden");
    if (req.url !== SERVE_SOCKET) return refuse("404 Not Found");
    const token = tokenFrom(req.headers["sec-websocket-protocol"]);
    const caller = who(token);
    if (!token || !caller) return refuse("401 Unauthorized");
    if (sockets.size >= MAX_SOCKETS) return refuse("503 Service Unavailable");
    wss.handleUpgrade(req, sock, head, (ws) => {
      const me = { ws, token, caller, alive: true };
      sockets.add(me);
      o.onPresence();
      const conn = serveHost(
        o.host,
        (m) => {
          if (ws.readyState !== ws.OPEN) return;
          if (ws.bufferedAmount > MAX_BEHIND) return ws.terminate();
          ws.send(JSON.stringify(m.t === "hello" ? ({ ...m, instance } satisfies ServeHello) : m));
        },
        o.may,
      );
      ws.on("pong", () => (me.alive = true));
      ws.on("message", (data, binary) => {
        if (binary) return ws.close(1003);
        conn.receive(String(data));
      });
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        sockets.delete(me);
        conn.close();
        o.onPresence();
      });
    });
  };
  // Finds connections that died without a word, and puts out a browser that was removed while connected.
  const beat = setInterval(() => {
    for (const s of sockets) {
      if (!s.alive || !who(s.token)) {
        s.ws.terminate();
        continue;
      }
      s.alive = false;
      s.ws.ping();
    }
  }, PING_MS);
  beat.unref();

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(JSON.stringify(body));
  };
  const text = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(body);
  };

  const api = async (req: IncomingMessage, res: ServerResponse, pathname: string) => {
    if (pathname === "/api/remote" && req.method === "GET") return json(res, 200, { on: true, serve: true } satisfies RemoteOffer);
    if (pathname === SERVE_PAIR && req.method === "POST") {
      // JSON only: a form on another site can't send it without asking first, and is never answered.
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "Send JSON." });
      const body = await readBody(req);
      let made: ReturnType<ServeAccess["redeem"]> = null;
      try {
        made = body ? o.access.redeem(body.code, body.name) : null;
      } catch {
        // The access file can't be read or written: nobody gets in.
      }
      if (!made) return json(res, 403, { error: "That code doesn't work. It may be mistyped, used or too old." });
      o.onPaired(made.browser.name);
      return json(res, 200, { token: made.token });
    }
    if (pathname === SERVE_SESSION) {
      const token = bearer(req);
      const caller = who(token);
      if (!caller) return json(res, 401, { error: "Not paired." });
      if (req.method === "GET") return json(res, 200, { protocol: PROTOCOL, name: o.name, version: o.version } satisfies ServeSession);
      if (req.method === "DELETE" && caller.kind === "browser") {
        o.access.remove(caller.id);
        for (const s of sockets) if (s.token === token) s.ws.terminate();
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { error: "Not found." });
  };

  const page = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (req.method !== "GET" && req.method !== "HEAD") return text(res, 405, "Method not allowed.");
    if (url.pathname === "/" || url.pathname === "/app") return void res.writeHead(302, { location: `${SERVE_GATE}${GATE_OPEN}`, "cache-control": "no-store" }).end();
    const target = new URL(web);
    target.pathname = url.pathname;
    target.search = url.search;
    // The rest of the website is the NeuralGTR server's own: a link there, not a copy here.
    if (!PAGES.includes(url.pathname) && !isAsset(url.pathname) && !/\.(webmanifest|js|css|svg|png|woff2?)$/.test(url.pathname))
      return void res.writeHead(302, { location: target.href, "cache-control": "no-store", "referrer-policy": "no-referrer" }).end();
    const headers = new Headers();
    for (const h of FORWARD) if (typeof req.headers[h] === "string") headers.set(h, req.headers[h]);
    const language = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${LOCALE_COOKIE}=`));
    if (language && /^[\w=-]{1,40}$/.test(language)) headers.set("cookie", language);
    const stop = new AbortController();
    res.on("close", () => stop.abort());
    let up: Response;
    try {
      up = await fetch(target, { method: req.method, headers, redirect: "manual", signal: stop.signal });
    } catch {
      return res.destroyed ? undefined : text(res, 502, `Couldn't reach ${web}, where ngtr serve gets this page from.`);
    }
    if (up.status >= 300 && up.status < 400 && up.status !== 304) {
      await up.body?.cancel();
      return text(res, 502, `${web} sends this page elsewhere (it may ask everyone to sign in), so ngtr serve can't show it.`);
    }
    const out: Record<string, string> = {};
    up.headers.forEach((v, k) => {
      if (!DROP.has(k)) out[k] = v;
    });
    // Never in another site's frame, whatever the server says.
    out["x-frame-options"] = "DENY";
    out["x-content-type-options"] = "nosniff";
    out["referrer-policy"] = "no-referrer";
    res.writeHead(up.status, out);
    if (!up.body) return void res.end();
    try {
      for await (const chunk of up.body) if (!res.write(chunk)) await new Promise<void>((r) => (res.once("drain", r), res.once("close", r)));
      res.end();
    } catch {
      res.destroy();
    }
  };

  const server: Server = createServer((req, res) => {
    if (!known(req)) return text(res, 403, "ngtr serve doesn't answer to this address. Open the one it printed, or give yours with --public-url.");
    const url = URL.parse(req.url ?? "", "http://ngtr.invalid");
    // An absolute or `//other` address in the request line would name another server.
    if (!url || url.host !== "ngtr.invalid" || !req.url?.startsWith("/")) return text(res, 400, "Bad request.");
    const done = url.pathname.startsWith("/api/") || url.pathname === "/api" ? api(req, res, url.pathname) : page(req, res, url);
    done.catch(() => (res.headersSent ? res.destroy() : json(res, 500, { error: "Something went wrong." })));
  });
  server.on("upgrade", upgrade);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port, o.address, () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  return {
    port,
    online: () => [...sockets].map((s) => s.caller),
    async close() {
      clearInterval(beat);
      for (const s of sockets) s.ws.terminate();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

async function readBody(req: IncomingMessage): Promise<{ code?: unknown; name?: unknown } | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) return null;
    parts.push(c);
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}
