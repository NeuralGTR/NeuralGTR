/**
 * The OAuth sign-in to a remote MCP server (docs/product/desktop.md#signing-in-to-mcp-servers), without where the
 * tokens are kept or how the browser is opened: the app keeps them encrypted with the system keychain (mcp-auth.ts),
 * `ngtr` in a file only you can read (desktop/cli/mcp.ts). The rules (addresses, metadata, the authorization request)
 * are in mcp-auth-rules.ts.
 *
 * Signing in is something the user starts, never a page or the agent: it listens on a random loopback port, opens
 * the server's sign-in page in the browser, and trades the code it comes back with (and the PKCE verifier) for
 * tokens, refreshed when they expire.
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

import {
  authServerMetadataUrls,
  authUrlAllowed,
  authorizeUrl,
  fallbackAuthServer,
  parseChallenge,
  readAuthCallback,
  readAuthServer,
  readTokens,
  resourceMetadataUrls,
  resourceOf,
  tokenFresh,
  type AuthServer,
  type Tokens,
} from "./mcp-auth-rules.js";
import type { TokenSource } from "./mcp.js";
import { ToolError } from "./rules.js";

export interface Entry {
  tokens: Tokens;
  clientId: string;
  clientSecret?: string;
  tokenEndpoint: string;
  resource: string;
}


/** Where the tokens are kept and how the sign-in page is opened, by whoever signs in (the app, or ngtr). */
export interface TokenStore {
  load(key: string): Promise<Entry | null>;
  /** `null` forgets the entry. Rejects when it can't be kept safely. */
  save(key: string, entry: Entry | null): Promise<void>;
  open(url: string): void | Promise<void>;
  /** Named on the page the browser shows at the end ("go back to …"). */
  app: string;
}

/** One server address is one sign-in, shared by every project and chat that uses it. */
const keyOf = (serverUrl: string) => resourceOf(serverUrl);

const TIMEOUT = 15_000;

async function getJson(url: string): Promise<unknown | null> {
  if (!authUrlAllowed(url)) return null;
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT) });
    return res.ok ? ((await res.json()) as unknown) : null;
  } catch {
    return null;
  }
}

async function postForm(url: string, form: Record<string, string>): Promise<unknown> {
  if (!authUrlAllowed(url)) throw new ToolError("The server's token address isn't one the app sends sign-ins to.");
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    throw new ToolError(`Couldn't reach the server's sign-in: ${e instanceof Error ? e.message : String(e)}`);
  }
  return res.json().catch(() => ({ error: `HTTP ${res.status}` }));
}

/** The server's authorization server, from its metadata; the older default paths when it has none. */
async function discover(serverUrl: string, challenge: string): Promise<{ as: AuthServer; scope?: string }> {
  const c = parseChallenge(challenge);
  for (const url of resourceMetadataUrls(serverUrl, c)) {
    const meta = (await getJson(url)) as { authorization_servers?: unknown; scopes_supported?: unknown } | null;
    const issuer = Array.isArray(meta?.authorization_servers) ? meta.authorization_servers.find((x): x is string => typeof x === "string" && authUrlAllowed(x)) : undefined;
    if (!issuer) continue;
    for (const m of authServerMetadataUrls(issuer)) {
      const v = await getJson(m);
      if (v) {
        const scopes = Array.isArray(meta?.scopes_supported) ? meta.scopes_supported.filter((x): x is string => typeof x === "string") : undefined;
        return { as: readAuthServer(v, issuer), scope: c.scope ?? scopes?.join(" ") };
      }
    }
    throw new ToolError("The server names a sign-in service, but its settings couldn't be read.");
  }
  for (const m of authServerMetadataUrls(new URL(serverUrl).origin)) {
    const v = await getJson(m);
    if (v) return { as: readAuthServer(v, new URL(serverUrl).origin), scope: c.scope };
  }
  return { as: fallbackAuthServer(serverUrl), scope: c.scope };
}

/** Registers the app with the server (RFC 7591) for this sign-in's redirect address: a public client, PKCE only. */
async function register(as: AuthServer, redirectUri: string): Promise<{ clientId: string; clientSecret?: string }> {
  if (!as.registrationEndpoint) throw new ToolError("The server doesn't let apps register for sign-in, so the app can't sign in to it. Add a token in its headers instead.");
  let res: Response;
  try {
    res = await fetch(as.registrationEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: "NeuralGTR Code",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (e) {
    throw new ToolError(`Couldn't register with the server's sign-in: ${e instanceof Error ? e.message : String(e)}`);
  }
  const b = (await res.json().catch(() => ({}))) as { client_id?: unknown; client_secret?: unknown };
  if (!res.ok || typeof b.client_id !== "string") throw new ToolError(`The server's sign-in refused to register the app (HTTP ${res.status}).`);
  return { clientId: b.client_id, ...(typeof b.client_secret === "string" ? { clientSecret: b.client_secret } : {}) };
}

const WAIT_MS = 5 * 60_000;
function donePage(ok: boolean, text: string): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NeuralGTR</title>
<style>:root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:0;opacity:.7;line-height:1.5}</style>
<main><h1>${ok ? "Signed in" : "Not signed in"}</h1><p>${text}</p></main>`;
}


/** Sign-ins kept in `st`: start one, forget one, ask whether there is one, and the token source a transport uses. */
export function oauth(st: TokenStore) {
  /** One sign-in at a time per server, so two clicks don't open two browser tabs. */
  const signingIn = new Map<string, Promise<void>>();

  /**
   * Signs in to the server at `serverUrl` in the browser and keeps the tokens. `challenge` is the server's
   * WWW-Authenticate header from a refused request, when there was one (it may say where the metadata is).
   */
  function signIn(serverUrl: string, challenge = ""): Promise<void> {
    const key = keyOf(serverUrl);
    const running = signingIn.get(key);
    if (running) return running;
    const p = (async () => {
      const { as, scope } = await discover(serverUrl, challenge);
      const verifier = randomBytes(32).toString("base64url");
      const state = randomBytes(24).toString("base64url");
      const resource = resourceOf(serverUrl);
      await new Promise<void>((resolve, reject) => {
        let finished = false;
        const http = createServer((req, res) => {
          const reply = (html: string, status = 200) => {
            res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
            res.end(html);
          };
          const got = req.method === "GET" && !finished ? readAuthCallback(new URL(req.url ?? "/", "http://127.0.0.1"), state) : null;
          if (!got) return reply(donePage(false, "This page isn't part of signing in."), 404);
          finished = true;
          if ("error" in got) {
            reply(donePage(false, `${got.error} You can close this tab.`));
            return end(new ToolError(got.error));
          }
          void exchange(got.code).then(
            () => (reply(donePage(true, `You can close this tab and go back to ${st.app}.`)), end()),
            (e: unknown) => (reply(donePage(false, `The sign-in didn't finish. Try again from ${st.app}.`)), end(e)),
          );
        });
        let client: { clientId: string; clientSecret?: string } | null = null;
        let redirectUri = "";
        const exchange = async (code: string) => {
          if (!client) throw new ToolError("Signing in didn't start.");
          const raw = await postForm(as.tokenEndpoint, {
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: client.clientId,
            code_verifier: verifier,
            resource,
            ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
          });
          const tokens = readTokens(raw, Date.now());
          await st.save(key, { tokens, clientId: client.clientId, ...(client.clientSecret ? { clientSecret: client.clientSecret } : {}), tokenEndpoint: as.tokenEndpoint, resource });
        };
        const timer = setTimeout(() => end(new ToolError("Signing in took too long. Try again.")), WAIT_MS);
        const end = (e?: unknown) => {
          clearTimeout(timer);
          http.close();
          if (e) reject(e instanceof Error ? e : new ToolError(String(e)));
          else resolve();
        };
        http.on("error", () => end(new ToolError(`${st.app} couldn't wait for the browser. Try again.`)));
        // Loopback only, on a port the system picks: nothing outside this computer can reach it.
        http.listen(0, "127.0.0.1", () => {
          const address = http.address();
          if (!address || typeof address === "string") return end(new ToolError(`${st.app} couldn't wait for the browser. Try again.`));
          redirectUri = `http://127.0.0.1:${address.port}/callback`;
          void register(as, redirectUri).then(
            (c) => {
              client = c;
              const url = authorizeUrl(as, { clientId: c.clientId, redirectUri, state, challenge: createHash("sha256").update(verifier).digest("base64url"), resource, scope });
              void st.open(url);
            },
            (e: unknown) => end(e),
          );
        });
      });
    })().finally(() => signingIn.delete(key));
    signingIn.set(key, p);
    return p;
  }

  const refreshing = new Map<string, Promise<boolean>>();

  /** Trades the refresh token for new tokens; false when there is none or the server refused (sign in again then). */
  function refresh(key: string): Promise<boolean> {
    const running = refreshing.get(key);
    if (running) return running;
    const p = (async () => {
      const e = await st.load(key);
      if (!e?.tokens.refreshToken) return false;
      try {
        const raw = await postForm(e.tokenEndpoint, {
          grant_type: "refresh_token",
          refresh_token: e.tokens.refreshToken,
          client_id: e.clientId,
          resource: e.resource,
          ...(e.clientSecret ? { client_secret: e.clientSecret } : {}),
        });
        await st.save(key, { ...e, tokens: readTokens(raw, Date.now(), e.tokens) });
        return true;
      } catch {
        // A refused refresh token is no use any more: the next request asks for a sign-in.
        await st.save(key, null).catch(() => undefined);
        return false;
      }
    })().finally(() => refreshing.delete(key));
    refreshing.set(key, p);
    return p;
  }

  /** The token source an HttpTransport uses for this server (mcp.ts): the stored token, refreshed when it expired. */
  function tokenSource(serverUrl: string): TokenSource {
    const key = keyOf(serverUrl);
    return {
      async token() {
        let e = await st.load(key);
        if (e && !tokenFresh(e.tokens, Date.now()) && (await refresh(key))) e = await st.load(key);
        return e?.tokens.accessToken ?? null;
      },
      refresh: () => refresh(key),
    };
  }

  return {
    signIn,
    signOut: (serverUrl: string) => st.save(keyOf(serverUrl), null),
    signedIn: async (serverUrl: string): Promise<boolean> => !!(await st.load(keyOf(serverUrl))),
    tokenSource,
  };
}
