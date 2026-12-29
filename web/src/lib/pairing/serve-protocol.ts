/**
 * How a browser or a program reaches `ngtr serve` (docs/product/remote.md#a-server-ngtr-serve): `agent-protocol/v1`
 * (lib/agent/wire.ts) over a WebSocket on the server's own address, let in with the server's key or a token a browser
 * got for a one-time code. The secret travels as a WebSocket subprotocol, never in an address (addresses end up in
 * logs) and never as a cookie (a browser sends those to every port of a host).
 */

export const SERVE_SOCKET = "/api/serve/socket";
export const SERVE_SESSION = "/api/serve/session";
export const SERVE_PAIR = "/api/serve/pair";
/** The subprotocol both sides speak; the server answers with this one only. */
export const SERVE_SUBPROTOCOL = "neuralgtr-agent-v1";
const TOKEN_PREFIX = "token.";

export const socketProtocols = (token: string): string[] => [SERVE_SUBPROTOCOL, `${TOKEN_PREFIX}${token}`];

/** The token in a `Sec-WebSocket-Protocol` header, or null when the client doesn't speak this protocol. */
export function tokenFrom(header: string | undefined): string | null {
  const offered = (header ?? "").split(",").map((p) => p.trim());
  if (!offered.includes(SERVE_SUBPROTOCOL)) return null;
  return offered.find((p) => p.startsWith(TOKEN_PREFIX))?.slice(TOKEN_PREFIX.length) ?? null;
}

/** `/api/remote` on a served address: `serve` says the page belongs to `ngtr serve`, not to a site with a relay. */
export interface RemoteOffer {
  on: boolean;
  serve?: boolean;
}

/** What `/api/serve/session` answers to someone who is let in. */
export interface ServeSession {
  protocol: string;
  /** The computer's name. */
  name: string;
  version: string;
}

/** The server's first message: agent-protocol's hello, with an id that changes when the server starts again. */
export interface ServeHello {
  t: "hello";
  protocol: string;
  instance: string;
}
