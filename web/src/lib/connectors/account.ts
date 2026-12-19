/**
 * Connectors kept in the NeuralGTR account (docs/product/connectors.md#where-a-connector-is-kept), shared by the
 * server's store and the desktop app. A connector lives in one of three places:
 *
 * - `device`: only in this desktop app, as before; nothing goes to the account.
 * - `account`: its name and address follow you to every desktop app signed in to the account; each one signs in itself.
 * - `account-signin`: the same, plus its sign-in (a token header, or the OAuth tokens), so it works there at once.
 *
 * Only the desktop app's main process reads and writes the account's copy: sign-ins never reach a page.
 */

export const CONNECTOR_PLACES = ["device", "account", "account-signin"] as const;
export type ConnectorPlace = (typeof CONNECTOR_PLACES)[number];

/** One connector as the account keeps it. `headers` and `oauth` are present only with its sign-in. */
export interface AccountConnector {
  name: string;
  url: string;
  signIn: boolean;
  /** Header values (a token connector's `Authorization`), only with its sign-in. */
  headers: Record<string, string>;
  /** The OAuth sign-in as the desktop app keeps it (JSON), only with its sign-in; null when there is none. */
  oauth: string | null;
  updatedAt: number;
}

export const MAX_ACCOUNT_CONNECTORS = 20;
const NAME = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_HEADERS = 10;
const MAX_HEADER_NAME = 100;
const MAX_HEADER_VALUE = 4_000;
const MAX_OAUTH = 16_000;

/** An address a connector may have: http(s), no user name or password in it, at most 2,000 characters. */
function connectorUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2_000) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * One connector from a request, checked, or null. Without its sign-in, any headers or OAuth sign-in sent with it are
 * dropped, so the account never keeps a secret the person didn't choose to keep there.
 */
export function readAccountConnector(input: unknown, now: number): AccountConnector | null {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = typeof o.name === "string" && NAME.test(o.name) ? o.name : null;
  const url = connectorUrl(o.url);
  if (!name || !url) return null;
  const signIn = o.signIn === true;
  const headers: Record<string, string> = {};
  if (signIn && o.headers && typeof o.headers === "object" && !Array.isArray(o.headers)) {
    const entries = Object.entries(o.headers as Record<string, unknown>);
    if (entries.length > MAX_HEADERS) return null;
    for (const [k, v] of entries) {
      if (typeof v !== "string" || !k || k.length > MAX_HEADER_NAME || v.length > MAX_HEADER_VALUE) return null;
      headers[k] = v;
    }
  }
  const oauth = signIn && typeof o.oauth === "string" && o.oauth.length <= MAX_OAUTH ? o.oauth : null;
  return { name, url, signIn, headers, oauth, updatedAt: now };
}

/** The account's list as stored, every unreadable entry left out. */
export function readAccountConnectors(input: unknown): AccountConnector[] {
  if (!Array.isArray(input)) return [];
  const out: AccountConnector[] = [];
  for (const item of input.slice(0, MAX_ACCOUNT_CONNECTORS)) {
    const c = readAccountConnector(item, typeof (item as { updatedAt?: unknown })?.updatedAt === "number" ? (item as { updatedAt: number }).updatedAt : 0);
    if (c && !out.some((x) => x.name === c.name)) out.push(c);
  }
  return out;
}

/** The list with one connector saved in it (replacing the one with its name); null when the list is full. */
export function withConnector(list: AccountConnector[], c: AccountConnector): AccountConnector[] | null {
  if (list.some((x) => x.name === c.name)) return list.map((x) => (x.name === c.name ? c : x));
  return list.length >= MAX_ACCOUNT_CONNECTORS ? null : [...list, c];
}

export const placeOf = (c: Pick<AccountConnector, "signIn">): Exclude<ConnectorPlace, "device"> => (c.signIn ? "account-signin" : "account");
export const isConnectorPlace = (v: unknown): v is ConnectorPlace => typeof v === "string" && (CONNECTOR_PLACES as readonly string[]).includes(v);
