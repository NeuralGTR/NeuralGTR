/**
 * This browser's token for the `ngtr serve` that serves the page (docs/product/remote.md#a-server-ngtr-serve), kept for
 * this address and port only: storage, unlike a cookie, isn't sent to the computer's other ports.
 */

const TOKEN_KEY = "neuralgtr.serve.token";

export function readServeToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** False when the browser keeps nothing: the next page couldn't use it. */
export function keepServeToken(token: string | null): boolean {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The page that lets a browser in, and says which computer it is connected to. */
export const SERVE_GATE = "/app/serve";
/** In the gate's hash: go on to Code without a stop when this browser is already in. */
export const GATE_OPEN = "#open";
/** In the gate's hash: Code was open and the server doesn't know this browser any more. */
export const GATE_REMOVED = "#removed";
