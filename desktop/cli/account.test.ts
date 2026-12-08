import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { addProvider, login, logout, providerConnections, readAccount, readProviders, removeProvider, serviceOrigin } from "./account";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "ngtr-account-"));

/** A stand-in for the service's token route: answers when the verifier hashes to the challenge the link page got. */
function service(): Promise<{ url: string; server: Server; approved: { challenge: string | null }; loggedOut: string[] }> {
  const approved = { challenge: null as string | null };
  const loggedOut: string[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url === "/api/auth/logout") {
        loggedOut.push(req.headers.authorization ?? "");
        return res.end("{}");
      }
      const b = JSON.parse(raw || "{}") as { code?: string; verifier?: string };
      const ok = b.code === "the-code" && createHash("sha256").update(b.verifier ?? "").digest("base64url") === approved.challenge;
      res.writeHead(ok ? 200 : 410, { "content-type": "application/json" });
      res.end(JSON.stringify(ok ? { token: "t".repeat(40), user: { email: "a@example.com" } } : { error: "This sign-in has ended." }));
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, server, approved, loggedOut })));
}

let open: Server | null = null;
afterEach(() => open?.close());

describe("ngtr login (loopback + PKCE, client=cli)", () => {
  it("opens the service's /link page for ngtr, takes the code on its loopback port, and saves the session privately", async () => {
    const s = await service();
    open = s.server;
    const dir = tmp();
    let page: URL | null = null;
    const account = await login(dir, s.url, (url) => {
      page = new URL(url);
      // What the service records when the person approves: the challenge; then the browser comes back with the code.
      s.approved.challenge = page.searchParams.get("challenge");
      void (async () => {
        const back = `http://127.0.0.1:${page!.searchParams.get("port")}/callback`;
        // Another page's request (wrong state) is turned away and doesn't use the attempt up.
        expect((await fetch(`${back}?code=x&state=wrong`)).status).toBe(404);
        await fetch(`${back}?code=the-code&state=${page!.searchParams.get("state")}`);
      })();
    });
    expect(page!.pathname).toBe("/link");
    expect(page!.searchParams.get("client")).toBe("cli");
    expect(account).toEqual({ server: s.url, token: "t".repeat(40), email: "a@example.com" });
    expect(readAccount(dir)).toEqual(account);
    if (process.platform !== "win32") expect(statSync(path.join(dir, "account.json")).mode & 0o777).toBe(0o600);

    // Signing out ends the session on the service with its token, and forgets it here.
    expect(await logout(dir)).toEqual(account);
    expect(s.loggedOut).toEqual([`Bearer ${"t".repeat(40)}`]);
    expect(readAccount(dir)).toBeNull();
  });

  it("fails plainly when the person turns it down in the browser, and saves nothing", async () => {
    const dir = tmp();
    await expect(
      login(dir, "http://127.0.0.1:9", (url) => {
        const u = new URL(url);
        void fetch(`http://127.0.0.1:${u.searchParams.get("port")}/callback?error=denied&state=${u.searchParams.get("state")}`);
      }),
    ).rejects.toThrow("turned down");
    expect(readAccount(dir)).toBeNull();
  });

  it.each([
    ["https://neuralgtr.com/", "https://neuralgtr.com"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["http://neuralgtr.com", null],
    ["https://user:pw@neuralgtr.com", null],
    ["not a url", null],
  ])("takes %s as the service %s", (raw, want) => expect(serviceOrigin(raw)).toBe(want));
});

describe("ngtr models add", () => {
  it("keeps providers and endpoints by name, privately, and turns them into connections", () => {
    const dir = tmp();
    expect(addProvider(dir, "anthropic", { key: "sk-ant-123456789" })).toMatchObject({ name: "anthropic", kind: "anthropic" });
    expect(addProvider(dir, "http://localhost:11434/v1/", { models: ["llama3"] })).toMatchObject({ name: "localhost", kind: "custom", baseUrl: "http://localhost:11434/v1", key: "" });
    // Added again, it replaces the first one.
    addProvider(dir, "anthropic", { key: "sk-ant-987654321" });
    expect(readProviders(dir).map((p) => p.name)).toEqual(["localhost", "anthropic"]);
    if (process.platform !== "win32") expect(statSync(path.join(dir, "providers.json")).mode & 0o777).toBe(0o600);
    const conns = providerConnections(readProviders(dir));
    expect(conns.map((c) => [c.kind, c.baseUrl, c.key])).toEqual([
      ["custom", "http://localhost:11434/v1", ""],
      ["anthropic", "https://api.anthropic.com", "sk-ant-987654321"],
    ]);
    expect(new Set(conns.map((c) => c.id)).size).toBe(2);

    expect(removeProvider(dir, "localhost")).toBe(true);
    expect(removeProvider(dir, "localhost")).toBe(false);
    expect(JSON.parse(readFileSync(path.join(dir, "providers.json"), "utf8"))).toHaveLength(1);
  });

  it.each([
    ["nonsense", { key: "k".repeat(20) }, "isn't a provider ngtr knows"],
    ["openai", {}, "needs --key"],
    ["openai", { key: "has a space" }, "spaces"],
    ["https://me:pw@example.com", {}, "not in the address"],
  ])("refuses %s %j", (what, o, error) => expect(addProvider(tmp(), what, o)).toEqual({ error: expect.stringContaining(error) }));
});
