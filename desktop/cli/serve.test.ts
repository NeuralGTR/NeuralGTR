import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as Socket } from "ws";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost } from "@/lib/agent/host";
import type { CodeSession, RunContext } from "@/lib/agent/protocol";
import { fullAccess } from "@/lib/pairing/full-access";
import { connectServe, type ServeState } from "@/lib/pairing/serve-client";
import { SERVE_SOCKET, socketProtocols } from "@/lib/pairing/serve-protocol";

import { asCodeProject, openFolders } from "./projects";
import { knownHosts, serve, type ServeOptions } from "./serve";
import { accessFile, CODE_TRIES, CODE_TTL_MS, MAX_BROWSERS, serveAccess } from "./serve-access";
import { serveScreen } from "./serve-screen";
import { listenOn, serveSubcommand, terminalAsker } from "./serve-command";

const cleanup: (() => unknown)[] = [];
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-serve-"));
});
afterEach(async () => {
  vi.useRealTimers();
  for (const c of cleanup.splice(0).reverse()) await c();
  rmSync(dir, { recursive: true, force: true });
});

const session = (id: string, projectId: string, more: Partial<CodeSession> = {}): CodeSession => ({ id, projectId, title: "Fix tests", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask", ...more });

/** The real server, host, tools and access file, with a stand-in for the NeuralGTR server the page comes from. */
async function start(o: Partial<ServeOptions> & { sessions?: (project: string) => CodeSession[] } = {}) {
  const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
  const web = createServer((req, res) => {
    seen.push({ url: req.url!, headers: req.headers });
    if (req.url === "/app/code?moved") return void res.writeHead(307, { location: "/login" }).end();
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "ngtr_session=theirs", "strict-transport-security": "max-age=1", "access-control-allow-origin": "*" });
    res.end("<html>Code</html>");
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise((r) => (web.closeAllConnections(), web.close(r))));
  const root = path.join(dir, "site");
  mkdirSync(root, { recursive: true });
  const folders = openFolders({ stateDir: path.join(dir, "state"), sandbox: false, plugins: false, askPlugin: () => null, askMcp: () => null });
  cleanup.push(() => folders.close());
  const project = folders.open(root);
  const prompts: string[] = [];
  const makeHost = () =>
    createHost({
      app: "ngtr",
      call: folders.call,
      complete: async (body, h) => {
        prompts.push(JSON.stringify(body));
        h.onDelta("Done.");
        h.onFinish("stop", null, []);
      },
      webTool: async () => ({ output: "", ok: true }),
      describe: async (a) => a,
      settings: () => ({ ...DEFAULT_CODE_SETTINGS, hooks: false, team: false }),
      skillsOff: () => new Set(),
      rules: { read: () => [], write: () => {} },
      store: { loadAll: async () => o.sessions?.(project.id) ?? [], put: async () => {}, delete: async () => {} },
    });
  const access = serveAccess(dir);
  const paired: string[] = [];
  const run = async (port = 0) => {
    const host = makeHost();
    await host.load();
    const remote = async (channel: string, arg?: unknown) =>
      channel === "code:projects" ? folders.list().map(asCodeProject) : channel === "code:info" ? { sandbox: false, platform: process.platform } : folders.call(channel, arg);
    const s = await serve({
      host,
      access,
      may: fullAccess(host, remote, (id) => folders.get(id) !== null),
      web: `http://127.0.0.1:${(web.address() as AddressInfo).port}`,
      address: "127.0.0.1",
      port,
      publicUrl: null,
      name: "box",
      version: "1.2.3",
      onPaired: (n) => paired.push(n),
      onPresence: () => {},
      ...o,
    });
    cleanup.push(() => s.close());
    return { host, ...s };
  };
  const first = await run();
  const origin = `http://127.0.0.1:${first.port}`;
  const ctx = { project: asCodeProject(project), model: "m", contextTokens: 100_000, sandbox: false, platform: process.platform } as RunContext;
  return { ...first, origin, access, folders, project, root, paired, prompts, seen, ctx, run };
}

/** A raw request, with any Host and headers a hostile client can send. */
const raw = (port: number, p: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: p, method: o.method ?? "GET", headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(o.body);
  });

/** Opens the socket as `headers` say; "open", or the status it was refused with. */
const knock = (port: number, o: { token?: string; protocols?: string[]; headers?: Record<string, string>; path?: string }) =>
  new Promise<number | "open">((resolve) => {
    const ws = new Socket(`ws://127.0.0.1:${port}${o.path ?? SERVE_SOCKET}`, o.protocols ?? socketProtocols(o.token ?? ""), { headers: o.headers });
    ws.on("open", () => (ws.close(), resolve("open")));
    ws.on("unexpected-response", (_r, res) => (resolve(res.statusCode!), ws.terminate()));
    ws.on("error", () => {});
  });

const live = (origin: string, token: string) => {
  const states: ServeState[] = [];
  const l = connectServe({ origin, token, onState: (s) => states.push(s) });
  cleanup.push(() => l.close());
  return { ...l, states, ready: () => vi.waitFor(() => expect(l.state().status).toBe("live"), 4000) };
};

describe("ngtr serve", () => {
  it("lets a browser in with a one-time code, and works in the folder it serves", async () => {
    const s = await start();
    const { code } = s.access.newCode();
    const r = await raw(s.port, "/api/serve/pair", { method: "POST", headers: { "content-type": "application/json", origin: s.origin }, body: JSON.stringify({ code: code.toLowerCase().replace("-", " "), name: "Firefox\u001b[2J, Linux" }) });
    const { token } = JSON.parse(r.body) as { token: string };
    expect(s.paired).toEqual(["Firefox[2J, Linux"]);
    expect(token).not.toBe(s.access.key());
    const l = live(s.origin, token);
    await l.ready();
    expect(await l.client.call("code:info")).toEqual({ sandbox: false, platform: process.platform });
    expect(((await l.client.call("code:projects")) as { id: string }[]).map((p) => p.id)).toEqual([s.project.id]);
    writeFileSync(path.join(s.root, "a.txt"), "x");
    expect(await l.client.call("code:files", { project: s.project.id })).toEqual(["a.txt"]);
    await l.client.command({ type: "session.create", session: session("s1", s.project.id) });
    await l.client.command({ type: "session.send", id: "s1", text: "Hello", ctx: s.ctx });
    expect(s.online()).toEqual([{ kind: "browser", id: s.access.browsers()[0].id }]);
    expect(l.client.view().sessions.s1.items.at(-1)).toMatchObject({ kind: "assistant", text: "Done." });
  });

  it("takes a code once, for a while, and only a few guesses", async () => {
    const s = await start();
    const pair = async (code: unknown) => (await raw(s.port, "/api/serve/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).status;
    expect(await pair("")).toBe(403);
    const once = s.access.newCode().code;
    expect(await pair(once)).toBe(200);
    expect(await pair(once)).toBe(403);
    // A newer code replaces the one before.
    const old = s.access.newCode().code;
    const now = s.access.newCode().code;
    expect(await pair(old)).toBe(403);
    expect(await pair(now)).toBe(200);
    const guessed = s.access.newCode().code;
    for (let i = 0; i < CODE_TRIES; i++) expect(await pair("AAAA-AAAA")).toBe(403);
    expect(await pair(guessed)).toBe(403);
    const { code, expiresAt } = s.access.newCode();
    vi.useFakeTimers({ toFake: ["Date"], now: expiresAt });
    expect(await pair(code)).toBe(403);
    expect(CODE_TTL_MS).toBeLessThanOrEqual(5 * 60_000);
  });

  it.each([
    ["a name that isn't this server's (DNS rebinding)", { host: "evil.example" }, 403],
    ["a name on this server's port", (p: number) => ({ host: `evil.example:${p}` }), 403],
    ["another port's Host", { host: "127.0.0.1:1" }, 403],
    ["another site's page", { origin: "https://evil.example" }, 403],
    ["a page on another port of this computer", { origin: "http://127.0.0.1:3000" }, 403],
    ["a sandboxed or local page", { origin: "null" }, 403],
    ["its own page", (p: number) => ({ origin: `http://localhost:${p}`, host: `localhost:${p}` }), "open"],
    ["a program (no Origin)", {}, "open"],
  ] as const)("checks Host and Origin before anything else: %s", async (_n, h, want) => {
    const s = await start();
    const headers = { ...(typeof h === "function" ? h(s.port) : h) } as Record<string, string>;
    expect(await knock(s.port, { token: s.access.key(), headers })).toBe(want);
    const status = (await raw(s.port, "/api/serve/session", { headers: { authorization: `Bearer ${s.access.key()}`, ...headers } })).status;
    expect(status).toBe(want === "open" ? 200 : 403);
    expect((await raw(s.port, "/app/code", { headers })).status).toBe(want === "open" ? 200 : 403);
  });

  it("opens the socket only with a secret, sent the way it's meant to be", async () => {
    const s = await start();
    const key = s.access.key();
    expect(await knock(s.port, { token: "" })).toBe(401);
    expect(await knock(s.port, { token: `${key}x` })).toBe(401);
    expect(await knock(s.port, { protocols: [`token.${key}`] })).toBe(401);
    expect(await knock(s.port, { protocols: [], path: `${SERVE_SOCKET}?token=${key}` })).toBe(404);
    expect(await knock(s.port, { protocols: ["neuralgtr-agent-v1"], headers: { cookie: `token=${key}`, authorization: `Bearer ${key}` } })).toBe(401);
    expect(await knock(s.port, { token: key })).toBe("open");
    // A damaged access file lets nobody in, not everybody.
    writeFileSync(accessFile(dir), "{}");
    expect(await knock(s.port, { token: key })).toBe(401);
    expect((await raw(s.port, "/api/serve/session", { headers: { authorization: `Bearer ${key}` } })).status).toBe(401);
  });

  it("holds every client to a paired device's access: nothing the app keeps to its own dialogs", async () => {
    const s = await start({ sessions: (p) => [session("here", p), session("private", p, { local: true }), session("elsewhere", "local:/other")] });
    const l = live(s.origin, s.access.key());
    await l.ready();
    expect(Object.keys(l.client.view().sessions)).toEqual(["here"]);
    for (const [channel, arg] of [
      ["computer:tool", { name: "run", args: {} }],
      ["code:secret-offer", { project: s.project.id, session: "here", callId: "c", name: "K", value: "v" }],
      ["code:tool", { project: s.project.id, name: "run_command", args: { command: "echo hi" } }],
      ["code:tool", { project: s.project.id, name: "write_file", args: { path: "x", content: "x" } }],
      ["code:plugins", { project: s.project.id, ask: true }],
      ["code:mcp-call", { project: s.project.id, name: "mcp__x__y" }],
      ["code:add-project", { root: "/" }],
      ["code:set-sandbox", { project: s.project.id, on: false }],
      ["code:files", { project: "local:/etc" }],
    ] as const)
      await expect(l.client.call(channel, arg), channel).rejects.toThrow();
    await expect(l.client.command({ type: "session.set", id: "here", set: { computer: true } })).rejects.toThrow(/computer/i);
    await expect(l.client.command({ type: "session.send", id: "elsewhere", text: "hi", ctx: s.ctx })).rejects.toThrow(/no such session/);
    await expect(l.client.command({ type: "session.delete", id: "elsewhere" })).rejects.toThrow(/no such session/);
    await expect(l.client.command({ type: "session.send", id: "private", text: "hi", ctx: s.ctx })).rejects.toThrow();
    await expect(l.client.command({ type: "session.send", id: "here", text: "hi", ctx: { ...s.ctx, project: { ...s.ctx.project, id: "local:/etc", root: "/etc" } } })).rejects.toThrow();
    await expect(l.client.command({ type: "session.create", session: session("x", "local:/etc") })).rejects.toThrow();
    await expect(l.client.command({ type: "sessions.import", sessions: [] } as never)).rejects.toThrow();
    // A folder and sandbox claimed by the client are replaced by the server's own.
    await l.client.command({ type: "session.send", id: "here", text: "hi", ctx: { ...s.ctx, sandbox: true, project: { ...s.ctx.project, root: "/etc" } } });
    expect(s.prompts).toHaveLength(1);
    // Nothing about the sessions it doesn't see reaches it later either.
    await s.host.handle({ type: "session.set", id: "elsewhere", set: { title: "Secret plans" } });
    await s.host.handle({ type: "session.set", id: "here", set: { title: "Seen" } });
    await vi.waitFor(() => expect(l.client.view().sessions.here.title).toBe("Seen"));
    expect(JSON.stringify(l.client.view())).not.toContain("Secret plans");
  });

  it("serves the page without the other server's sessions, and none of its API", async () => {
    const s = await start();
    const r = await raw(s.port, "/app/code", { headers: { cookie: "neuralgtr-locale=de; ngtr_session=mine; other=1", authorization: "Bearer x", "x-forwarded-for": "1.2.3.4" } });
    expect(r).toMatchObject({ status: 200, body: "<html>Code</html>" });
    expect(s.seen[0].headers.cookie).toBe("neuralgtr-locale=de");
    expect(s.seen[0].headers.authorization).toBeUndefined();
    expect(s.seen[0].headers["x-forwarded-for"]).toBeUndefined();
    for (const h of ["set-cookie", "strict-transport-security", "access-control-allow-origin"]) expect(r.headers[h], h).toBeUndefined();
    expect(r.headers["x-frame-options"]).toBe("DENY");
    expect((await raw(s.port, "/")).headers.location).toBe("/app/serve#open");
    expect((await raw(s.port, "/_next/static/x.js")).status).toBe(200);
    const before = s.seen.length;
    for (const p of ["/api/chat", "/api/models", "/api/auth/session", "/api", "/api/serve/other", "/api/relay/x"]) expect((await raw(s.port, p)).status, p).toBe(404);
    expect((await raw(s.port, "/app/code", { method: "POST" })).status).toBe(405);
    expect((await raw(s.port, "/docs/code")).headers.location).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/docs\/code$/);
    for (const p of ["//evil.example/x", "http://evil.example/x", "*"]) expect((await raw(s.port, p)).status, p).toBe(400);
    expect(s.seen).toHaveLength(before);
    expect((await raw(s.port, "/app/code?moved")).status).toBe(502);
    expect(JSON.parse((await raw(s.port, "/api/remote")).body)).toEqual({ on: true, serve: true });
  });

  it("takes a code only as JSON, and a small one", async () => {
    const s = await start();
    const { code } = s.access.newCode();
    const post = (type: string, body: string) => raw(s.port, "/api/serve/pair", { method: "POST", headers: { "content-type": type }, body });
    expect((await post("text/plain", JSON.stringify({ code }))).status).toBe(415);
    expect((await post("application/x-www-form-urlencoded", `code=${code}`)).status).toBe(415);
    expect((await post("application/json", JSON.stringify({ code, name: "x".repeat(10_000) }))).status).toBe(403);
    expect((await post("application/json", "null")).status).toBe(403);
    expect((await post("application/json", JSON.stringify({ code }))).status).toBe(200);
  });

  it("puts a browser out when it disconnects itself, and tells it so", async () => {
    const s = await start();
    const { token } = s.access.redeem(s.access.newCode().code, "Chrome")!;
    const l = live(s.origin, token);
    await l.ready();
    expect((await raw(s.port, "/api/serve/session", { method: "DELETE", headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    await vi.waitFor(() => expect(l.state().status).toBe("refused"), 4000);
    // The key isn't a browser: it can't be put out this way.
    expect((await raw(s.port, "/api/serve/session", { method: "DELETE", headers: { authorization: `Bearer ${s.access.key()}` } })).status).toBe(404);
  });

  it("comes back after the server restarts, with the new server's sessions", async () => {
    const s = await start();
    const l = live(s.origin, s.access.key());
    await l.ready();
    for (let i = 0; i < 3; i++) await l.client.command({ type: "session.create", session: session(`old${i}`, s.project.id) });
    await s.close();
    await vi.waitFor(() => expect(l.state().status).toBe("lost"));
    const again = await s.run(s.port);
    await again.host.handle({ type: "session.create", session: session("new", s.project.id) });
    await l.ready();
    expect(Object.keys(l.client.view().sessions)).toEqual(["new"]);
  });
});

describe("where it listens", () => {
  const f = { port: "", address: "", allowNetwork: false, publicUrl: "" };
  it("is this computer only, unless the second flag says otherwise", () => {
    expect(listenOn(f)).toMatchObject({ address: "127.0.0.1", publicUrl: null });
    expect(listenOn({ ...f, address: "::1", port: "0" })).toMatchObject({ address: "::1", port: 0 });
    for (const address of ["0.0.0.0", "::", "192.168.1.5"]) expect(() => listenOn({ ...f, address }), address).toThrow(/--allow-network/);
    expect(listenOn({ ...f, address: "0.0.0.0", allowNetwork: true }).address).toBe("0.0.0.0");
    for (const bad of [{ address: "example.com" }, { address: "127.0.0.1.evil.example" }, { port: "80x" }, { port: "70000" }, { publicUrl: "http://x.example" }, { publicUrl: "https://x.example/path" }, { publicUrl: "https://u:p@x.example" }])
      expect(() => listenOn({ ...f, ...bad }), JSON.stringify(bad)).toThrow();
    expect(listenOn({ ...f, publicUrl: "https://code.example/" }).publicUrl).toBe("https://code.example");
  });
  it("answers to addresses, never to a name that merely points here", () => {
    expect([...knownHosts("127.0.0.1", 9)]).toEqual(["127.0.0.1:9", "localhost:9", "[::1]:9"]);
    expect(knownHosts("0.0.0.0", 9).has(`${os.hostname().toLowerCase()}:9`)).toBe(false);
  });
  it("behind a proxy, answers to its public address over HTTPS only", async () => {
    const s = await start({ publicUrl: "https://code.example" });
    const token = s.access.key();
    expect(await knock(s.port, { token, headers: { host: "code.example", origin: "https://code.example" } })).toBe("open");
    expect(await knock(s.port, { token, headers: { host: "code.example", origin: "http://code.example" } })).toBe(403);
    expect(await knock(s.port, { token, headers: { host: "code.example", origin: "https://code.example.evil.example" } })).toBe(403);
  });
});

describe("who may use it", () => {
  it("is kept in a private file, without any browser's token or code in it", () => {
    const a = serveAccess(dir);
    const { code } = a.newCode();
    expect(readFileSync(accessFile(dir), "utf8")).not.toContain(code.replace("-", ""));
    expect([a.waiting(code), a.waiting("AAAA-AAAA")]).toEqual([true, false]);
    const { token, browser } = a.redeem(code, "Chrome")!;
    expect(a.waiting(code)).toBe(false);
    if (process.platform !== "win32") expect(statSync(accessFile(dir)).mode & 0o777).toBe(0o600);
    expect(readFileSync(accessFile(dir), "utf8")).not.toContain(token);
    // Another process (ngtr serve remove) puts it out of the running server's reach.
    const other = serveAccess(dir);
    expect(a.check(token)).toEqual({ kind: "browser", id: browser.id });
    const out: string[] = [];
    expect(serveSubcommand(dir, ["remove", "chrome"], (t) => out.push(t))).toBe(0);
    expect(a.check(token)).toBeNull();
    const t2 = a.redeem(other.newCode().code, "Chrome")!.token;
    const key = a.key();
    other.reset();
    expect([a.check(t2), a.check(key), a.check(other.key())]).toEqual([null, null, { kind: "key" }]);
  });
  it("forgets a browser that stays away, and keeps no more than a few", () => {
    const a = serveAccess(dir);
    const tokens = Array.from({ length: MAX_BROWSERS + 2 }, () => a.redeem(a.newCode().code, "B")!.token);
    expect(a.browsers()).toHaveLength(MAX_BROWSERS);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 24 * 60 * 60_000 });
    expect(a.check(tokens.at(-1))).toBeNull();
    expect(a.browsers()).toEqual([]);
  });
});

describe("the terminal screen", () => {
  const base = { version: "v1", url: "http://127.0.0.1:1", folders: ["/a", "/b"], code: null, browsers: [], programs: 0, exposed: false, interactive: true };
  it("shows the address, the code and who is connected, and nothing a browser's name could draw", () => {
    const text = serveScreen({ ...base, code: { code: "AAAA-BBBB", link: "http://x/app/serve#code=AAAA-BBBB", expiresAt: Date.now() }, programs: 1, exposed: true, browsers: [{ name: "Fire\u001b[2Jfox", seenAt: 0, online: true }] }, false);
    for (const part of ["http://127.0.0.1:1", "/a", "/b", "AAAA-BBBB", "● Fire[2Jfox", "1 program", "plain HTTP"]) expect(text).toContain(part);
    expect(text).not.toContain("\u001b");
  });
  it("says so when nobody is connected and no code is waiting", () => {
    const text = serveScreen(base, false);
    expect(text).toContain("none yet");
    expect(text).toContain("Press Enter");
    expect(serveScreen({ ...base, interactive: false }, false)).toContain("ngtr serve code");
  });
});

describe("questions in the terminal", () => {
  it("are asked one at a time, and only a yes is a yes", async () => {
    const input = new PassThrough();
    const out: string[] = [];
    let lines = 0;
    const t = terminalAsker(input, (q) => q && out.push(q), () => lines++);
    const answers = Promise.all([t.confirm("Run \u001b[31mevil\u202e?"), t.confirm("Two?"), t.confirm("Three?")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("Run [31mevil?");
    input.write("y\nsure\n");
    await vi.waitFor(() => expect(out).toHaveLength(3));
    // The terminal closes: nobody said yes.
    input.end();
    expect(await answers).toEqual([true, false, false]);
    expect(lines).toBe(0);
  });
});
