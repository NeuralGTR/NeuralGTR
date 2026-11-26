import { describe, expect, it } from "vitest";

import { cleanServer, linkUrl, parseCallback, pkce } from "./account";

const ID = "abcdefghijklmnopabcdefghijklmnop";

describe("cleanServer", () => {
  it.each([
    ["https://neuralgtr.example/", "https://neuralgtr.example"],
    ["neuralgtr.example", "https://neuralgtr.example"],
    ["http://192.168.1.4:3000/chat?x=1", "http://192.168.1.4:3000"],
    ["  https://a.example:8443  ", "https://a.example:8443"],
  ])("keeps the origin of %s", (input, origin) => expect(cleanServer(input)).toBe(origin));

  it.each(["", "ftp://a.example", "javascript:alert(1)", "https://user:pw@a.example", "chrome://extensions", "http://"])("refuses %s", (input) => expect(cleanServer(input)).toBeNull());
});

describe("sign-in", () => {
  it("makes an S256 PKCE pair the server accepts (43-character base64url challenge)", async () => {
    const p = await pkce();
    expect(p.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.verifier.length).toBeGreaterThanOrEqual(43);
    expect(p.state.length).toBeGreaterThanOrEqual(16);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p.verifier)));
    const b64url = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(b64url).toBe(p.challenge);
  });

  it("opens the server's /link page in its extension form, never with a port", () => {
    const u = new URL(linkUrl("https://n.example", ID, { state: "s".repeat(20), challenge: "c".repeat(43) }));
    expect(u.origin + u.pathname).toBe("https://n.example/link");
    expect(u.searchParams.get("extension")).toBe(ID);
    expect(u.searchParams.has("port")).toBe(false);
  });

  it("takes the code only from this extension's callback with the state it sent", () => {
    const ok = `https://${ID}.chromiumapp.org/callback?code=abc&state=st123`;
    expect(parseCallback(ok, ID, "st123")).toEqual({ code: "abc" });
    expect(parseCallback(ok, ID, "other")).toHaveProperty("error");
    expect(parseCallback(`https://${"b".repeat(32)}.chromiumapp.org/callback?code=abc&state=st123`, ID, "st123")).toHaveProperty("error");
    expect(parseCallback(`https://evil.example/callback?code=abc&state=st123`, ID, "st123")).toHaveProperty("error");
    expect(parseCallback(`https://${ID}.chromiumapp.org/callback?error=denied&state=st123`, ID, "st123")).toEqual({ error: "You didn't sign the extension in." });
  });
});
