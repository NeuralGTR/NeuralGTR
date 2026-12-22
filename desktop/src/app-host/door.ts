/**
 * The way the native app's own requests reach the bundled web app: chats, uploads, the account's pages of data. Where
 * the Electron window has `neuralgtr://app`, the native app has this loopback address and a key of this launch, and a
 * request through it is answered the same way (`WebServer.answer`, src/web-server.ts). Other programs and web pages on
 * the computer don't have the key, and the server's own secret never leaves this process.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const KEY_HEADER = "x-neuralgtr-app";

const digest = (s: string) => createHash("sha256").update(s).digest();
/** About one connection, or no longer true once the body was unpacked. */
const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding", "host", KEY_HEADER]);

export async function openDoor(answer: (req: Request) => Promise<Response>): Promise<{ origin: string; key: string }> {
  const key = randomBytes(32).toString("base64url");
  const expected = digest(key);
  let host = "";

  const allowed = (req: IncomingMessage) => {
    const given = req.headers[KEY_HEADER];
    // A page never gets here: it has an origin, and a name it had pointed at this address would be in `host`.
    return typeof given === "string" && timingSafeEqual(digest(given), expected) && req.headers.host === host && req.headers.origin === undefined;
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = URL.canParse(req.url ?? "", "http://app") ? new URL(req.url ?? "", "http://app") : null;
    if (!allowed(req) || !url || url.host !== "app") return void res.writeHead(403).end();
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name) && value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : (Readable.toWeb(req) as ReadableStream);
    const got = await answer(new Request(url, { method: req.method, headers, body, ...(body ? { duplex: "half" } : {}) } as RequestInit));
    res.statusCode = got.status;
    for (const [name, value] of got.headers) if (!HOP.has(name) && name !== "set-cookie") res.setHeader(name, value);
    res.flushHeaders();
    // A client that goes away stops the answer, and with it the model's reply.
    if (got.body) await pipeline(Readable.fromWeb(got.body as Parameters<typeof Readable.fromWeb>[0]), res);
    else res.end();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) return void res.destroy();
      console.warn(`${req.method} ${(req.url ?? "").split("?")[0]} failed: ${e instanceof Error ? e.message : String(e)}`);
      res.writeHead(502).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin: `http://${host}`, key };
}
