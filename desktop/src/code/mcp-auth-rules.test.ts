import { describe, expect, it } from "vitest";

import { authServerMetadataUrls, authUrlAllowed, authorizeUrl, parseChallenge, readAuthCallback, readAuthServer, readTokens, resourceMetadataUrls, tokenFresh } from "./mcp-auth-rules.js";

describe("MCP sign-in rules", () => {
  it.each<[string, boolean]>([
    ["https://auth.example.com/token", true],
    ["http://127.0.0.1:8080/token", true],
    ["http://localhost/token", true],
    ["http://auth.example.com/token", false],
    ["https://user:pw@auth.example.com/", false],
    ["file:///etc/passwd", false],
    ["not a url", false],
  ])("sends sign-in requests to %s: %s", (url, ok) => expect(authUrlAllowed(url)).toBe(ok));

  it("reads the server's challenge and finds its metadata, the challenge's address first", () => {
    const c = parseChallenge('Bearer realm="mcp", resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp", scope="read write"');
    expect(c).toEqual({ resourceMetadata: "https://api.example.com/.well-known/oauth-protected-resource/mcp", scope: "read write" });
    expect(resourceMetadataUrls("https://api.example.com/mcp", c)).toEqual([
      "https://api.example.com/.well-known/oauth-protected-resource/mcp",
      "https://api.example.com/.well-known/oauth-protected-resource",
    ]);
    // A challenge pointing at plain http elsewhere is ignored.
    expect(resourceMetadataUrls("https://api.example.com/", { resourceMetadata: "http://evil.example/x" })).toEqual(["https://api.example.com/.well-known/oauth-protected-resource"]);
    expect(authServerMetadataUrls("https://auth.example.com/tenant1")[0]).toBe("https://auth.example.com/.well-known/oauth-authorization-server/tenant1");
  });

  it.each<[string, Record<string, unknown>, RegExp | null]>([
    ["good metadata", { authorization_endpoint: "https://a.example/authorize", token_endpoint: "https://a.example/token", code_challenge_methods_supported: ["S256"] }, null],
    ["no PKCE", { authorization_endpoint: "https://a.example/authorize", token_endpoint: "https://a.example/token", code_challenge_methods_supported: ["plain"] }, /PKCE/],
    ["plain http endpoints", { authorization_endpoint: "http://a.example/authorize", token_endpoint: "https://a.example/token" }, /address/],
    ["no token endpoint", { authorization_endpoint: "https://a.example/authorize" }, /missing/],
  ])("checks an authorization server's metadata: %s", (_name, meta, error) => {
    if (error) expect(() => readAuthServer(meta, "https://a.example")).toThrow(error);
    else expect(readAuthServer(meta, "https://a.example").tokenEndpoint).toBe("https://a.example/token");
  });

  it("asks for a code with PKCE, naming the server as the resource", () => {
    const u = new URL(
      authorizeUrl(
        { issuer: "https://a.example", authorizationEndpoint: "https://a.example/authorize?tenant=1", tokenEndpoint: "https://a.example/token" },
        { clientId: "c1", redirectUri: "http://127.0.0.1:5000/callback", state: "s", challenge: "ch", resource: "https://api.example.com/mcp", scope: "read" },
      ),
    );
    expect(Object.fromEntries(u.searchParams)).toEqual({
      tenant: "1",
      response_type: "code",
      client_id: "c1",
      redirect_uri: "http://127.0.0.1:5000/callback",
      state: "s",
      code_challenge: "ch",
      code_challenge_method: "S256",
      resource: "https://api.example.com/mcp",
      scope: "read",
    });
  });

  it("takes the browser's return only for this attempt", () => {
    expect(readAuthCallback(new URL("http://127.0.0.1/callback?code=c&state=s"), "s")).toEqual({ code: "c" });
    expect(readAuthCallback(new URL("http://127.0.0.1/callback?code=c&state=other"), "s")).toBeNull();
    expect(readAuthCallback(new URL("http://127.0.0.1/else?code=c&state=s"), "s")).toBeNull();
    expect(readAuthCallback(new URL("http://127.0.0.1/callback?error=access_denied&state=s"), "s")).toEqual({ error: "Signing in was turned down in the browser." });
  });

  it("reads tokens, keeps a refresh token the server didn't send again, and refreshes a minute early", () => {
    const t = readTokens({ access_token: "a", token_type: "Bearer", expires_in: 3600, refresh_token: "r" }, 0);
    expect(t).toEqual({ accessToken: "a", refreshToken: "r", expiresAt: 3_600_000 });
    expect(readTokens({ access_token: "b" }, 0, t).refreshToken).toBe("r");
    expect(() => readTokens({ error: "invalid_grant" }, 0)).toThrow(/invalid_grant/);
    expect(() => readTokens({ access_token: "a", token_type: "mac" }, 0)).toThrow(/kind of token/);
    expect(tokenFresh(t, 3_600_000 - 61_000)).toBe(true);
    expect(tokenFresh(t, 3_600_000 - 59_000)).toBe(false);
  });
});
