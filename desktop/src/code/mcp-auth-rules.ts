/**
 * Signing in to a remote MCP server with OAuth (docs/product/desktop.md#signing-in-to-mcp-servers), the pure part:
 * where the server's metadata is, which addresses are allowed, the authorization request and reading the token
 * answer. The flow is the one the MCP spec (2025-06-18) asks of clients: protected resource metadata (RFC 9728), the
 * authorization server's metadata (RFC 8414, or OpenID discovery), dynamic client registration (RFC 7591), and the
 * authorization code flow with PKCE on a loopback redirect (RFC 8252), naming the server as the `resource` (RFC 8707).
 * mcp-auth.ts does the requests, the browser and the storage.
 */

/** The parts of a `WWW-Authenticate: Bearer ...` header the flow uses. */
export function parseChallenge(header: string): { resourceMetadata?: string; scope?: string } {
  const out: { resourceMetadata?: string; scope?: string } = {};
  for (const m of header.matchAll(/([A-Za-z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const value = (m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1");
    if (m[1].toLowerCase() === "resource_metadata") out.resourceMetadata = value;
    if (m[1].toLowerCase() === "scope") out.scope = value;
  }
  return out;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether the app may send sign-in requests to `raw`: HTTPS, or plain HTTP only on this computer (a server you run
 * locally), no user name or password in it. Every address from a server's metadata is checked with this, since the
 * metadata comes from the server.
 */
export function authUrlAllowed(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
}

/** Where to look for the server's protected resource metadata, best first (RFC 9728 section 3.1). */
export function resourceMetadataUrls(serverUrl: string, challenge: { resourceMetadata?: string }): string[] {
  const u = new URL(serverUrl);
  const path = u.pathname.replace(/\/$/, "");
  const urls = [challenge.resourceMetadata, path ? `${u.origin}/.well-known/oauth-protected-resource${path}` : undefined, `${u.origin}/.well-known/oauth-protected-resource`];
  return [...new Set(urls.filter((x): x is string => !!x && authUrlAllowed(x)))];
}

/** Where an authorization server's metadata is (RFC 8414 section 3, then OpenID discovery), best first. */
export function authServerMetadataUrls(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/$/, "");
  return path
    ? [`${u.origin}/.well-known/oauth-authorization-server${path}`, `${u.origin}/.well-known/openid-configuration${path}`, `${u.origin}${path}/.well-known/openid-configuration`]
    : [`${u.origin}/.well-known/oauth-authorization-server`, `${u.origin}/.well-known/openid-configuration`];
}

export interface AuthServer {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopes?: string[];
}

/**
 * An authorization server's metadata, checked: both endpoints present and allowed, and PKCE with S256 offered (the
 * spec requires it; a server that lists no methods is taken at its word that it supports S256).
 */
export function readAuthServer(v: unknown, issuer: string): AuthServer {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const auth = typeof o.authorization_endpoint === "string" ? o.authorization_endpoint : "";
  const token = typeof o.token_endpoint === "string" ? o.token_endpoint : "";
  if (!authUrlAllowed(auth) || !authUrlAllowed(token)) throw new Error("The server's sign-in settings are missing or use an address the app won't send sign-ins to.");
  const methods = Array.isArray(o.code_challenge_methods_supported) ? o.code_challenge_methods_supported : null;
  if (methods && !methods.includes("S256")) throw new Error("The server's sign-in doesn't support PKCE (S256), which the app needs.");
  const reg = typeof o.registration_endpoint === "string" && authUrlAllowed(o.registration_endpoint) ? o.registration_endpoint : undefined;
  const scopes = Array.isArray(o.scopes_supported) ? o.scopes_supported.filter((x): x is string => typeof x === "string") : undefined;
  return { issuer: typeof o.issuer === "string" ? o.issuer : issuer, authorizationEndpoint: auth, tokenEndpoint: token, ...(reg ? { registrationEndpoint: reg } : {}), ...(scopes ? { scopes } : {}) };
}

/**
 * Servers from before protected resource metadata (protocol 2025-03-26) put the authorization server at the MCP
 * server's own origin, with these default paths when it has no metadata either.
 */
export function fallbackAuthServer(serverUrl: string): AuthServer {
  const o = new URL(serverUrl).origin;
  return { issuer: o, authorizationEndpoint: `${o}/authorize`, tokenEndpoint: `${o}/token`, registrationEndpoint: `${o}/register` };
}

/** The resource indicator for the server (RFC 8707): its URL without a fragment. */
export const resourceOf = (serverUrl: string) => {
  const u = new URL(serverUrl);
  u.hash = "";
  return u.toString();
};

export function authorizeUrl(
  as: AuthServer,
  q: { clientId: string; redirectUri: string; state: string; challenge: string; resource: string; scope?: string },
): string {
  const u = new URL(as.authorizationEndpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", q.clientId);
  u.searchParams.set("redirect_uri", q.redirectUri);
  u.searchParams.set("state", q.state);
  u.searchParams.set("code_challenge", q.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("resource", q.resource);
  if (q.scope) u.searchParams.set("scope", q.scope);
  return u.toString();
}

/** The browser's return to the loopback listener: the code, the server's refusal, or null for any other request (a 404). */
export function readAuthCallback(url: URL, state: string): { code: string } | { error: string } | null {
  if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) return null;
  const code = url.searchParams.get("code");
  if (code) return { code };
  const err = url.searchParams.get("error");
  return { error: err === "access_denied" ? "Signing in was turned down in the browser." : `The server didn't sign you in${err ? ` (${err.slice(0, 60)})` : ""}.` };
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working (ms since the epoch), when the server said. */
  expiresAt?: number;
  scope?: string;
}

/** A token endpoint's answer, checked; `old` keeps a refresh token the server didn't send again. */
export function readTokens(v: unknown, now: number, old?: Tokens): Tokens {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.access_token !== "string" || !o.access_token) {
    const why = typeof o.error_description === "string" ? o.error_description : typeof o.error === "string" ? o.error : "no token";
    throw new Error(`The server didn't give a sign-in token (${why.slice(0, 200)}).`);
  }
  if (typeof o.token_type === "string" && o.token_type.toLowerCase() !== "bearer") throw new Error("The server gave a kind of token the app doesn't use.");
  const expires = typeof o.expires_in === "number" && o.expires_in > 0 ? now + o.expires_in * 1000 : undefined;
  const refresh = typeof o.refresh_token === "string" && o.refresh_token ? o.refresh_token : old?.refreshToken;
  return {
    accessToken: o.access_token,
    ...(refresh ? { refreshToken: refresh } : {}),
    ...(expires ? { expiresAt: expires } : {}),
    ...(typeof o.scope === "string" ? { scope: o.scope } : old?.scope ? { scope: old.scope } : {}),
  };
}

/** A token is used until a minute before it expires; then it is refreshed first. */
export const tokenFresh = (t: Tokens, now: number) => !t.expiresAt || t.expiresAt - 60_000 > now;
