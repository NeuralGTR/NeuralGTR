/** Requests to the app's own server through the host's loopback address (desktop/src/app-host/door.ts). */

import { Agent, fetch as send, type RequestInit as SendInit } from "undici";

import type { PageOptions } from "./page";

/** A model on this computer can think for longer than undici waits by itself; Stop ends a request instead. */
const patient = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

/** `locale`: the language the window is in, for what the server says when something is wrong. */
export function throughDoor(door: { origin: string; key: string }, locale: string): PageOptions["request"] {
  return async (path, init) => {
    const headers = new Headers(init.headers);
    headers.set("x-neuralgtr-app", door.key);
    headers.set("accept-language", locale);
    let body = init.body ?? undefined;
    if (body !== undefined && typeof body !== "string") {
      // Forms and files as the bytes they are sent as.
      const packed = new Response(body);
      const type = packed.headers.get("content-type");
      if (type && !headers.has("content-type")) headers.set("content-type", type);
      body = new Uint8Array(await packed.arrayBuffer());
    }
    const sent = { method: init.method, headers: [...headers], body, signal: init.signal, dispatcher: patient } as SendInit;
    return (await send(door.origin + path, sent)) as unknown as Response;
  };
}
