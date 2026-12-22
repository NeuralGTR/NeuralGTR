/**
 * The native app's host through the lines the app writes and reads: the real services of the main process behind the
 * stand-in for Electron, with the app's answers played by the test. Only the agent host's process is a stand-in.
 */

import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { HostConfig, ToHost } from "@/lib/agent/node/host-process";
import type { HostCommand, HostView } from "@/lib/agent/protocol";

/** The agent host's process: it answers as host-process.ts does. */
const child = vi.hoisted(() => ({ said: [] as unknown[], now: null as null | { emit(event: string, arg: unknown): void } }));
vi.mock("electron", async () => ({
  ...(await import("./electron")),
  utilityProcess: {
    fork: () => {
      const p = Object.assign(new EventEmitter(), {
        stdout: null,
        stderr: null,
        kill: () => true,
        postMessage: (m: ToHost & { id?: number }) => {
          child.said.push(m);
          const value = m.t === "snapshot" ? { loaded: true, sessions: {}, running: {}, automations: [], seq: 4 } : m.t === "models" ? [{ id: "m1" }] : true;
          if (typeof m.id === "number") queueMicrotask(() => p.emit("message", { t: "reply", id: m.id, ok: true, value }));
        },
      });
      child.now = p;
      return p;
    },
  },
}));
vi.mock("../code/screen-system.js", () => import("./screen-system"));
vi.mock("../code/browser.js", () => import("./browser"));

const { followLanguage } = await import("../app-locale");
const { CALLS } = await import("../bridge-calls");
const { startServices, stopServices } = await import("../services");
const { appCalls } = await import("./calls");
const { answers, configure, invoke, onWindowMessage } = await import("./electron");
const { askThrough } = await import("./native");
const { serveApp, toLine } = await import("./serve");
const { codeSettingsIn } = await import("./settings");

const base = mkdtempSync(path.join(os.tmpdir(), "ngtr-app-host-"));
const data = path.join(base, "data");
const file = path.join(data, "code-settings.json");
type Line = { t: string; id?: number; ok?: boolean; value?: unknown; error?: string; what?: string; arg?: unknown; channel?: string; data?: unknown; ev?: { seq: number } };
let lines: Line[] = [];
/** What the app answers, by question; none is a refusal. */
let replies: Record<string, unknown> = {};
let asked: string[] = [];
let link: ReturnType<typeof serveApp>;
let settings: ReturnType<typeof codeSettingsIn>;
let lastId = 0;

async function send(m: object): Promise<Line> {
  const id = ++lastId;
  link.receive(JSON.stringify({ ...m, id }));
  return vi.waitFor(() => lines.find((l) => l.t === "reply" && l.id === id) ?? Promise.reject(new Error("no reply")), { timeout: 5000, interval: 2 });
}
const call = (channel: string, arg: unknown = {}) => send({ t: "call", channel, arg });

beforeAll(async () => {
  vi.stubEnv("HOME", path.join(base, "home"));
  vi.stubEnv("USERPROFILE", path.join(base, "home"));
  mkdirSync(path.join(base, "home"));
  // A packaged app's resources: only that the agent host is there is looked at.
  const resources = path.join(base, "resources");
  mkdirSync(path.join(resources, "agent-host"), { recursive: true });
  writeFileSync(path.join(resources, "agent-host", "host.cjs"), "");
  configure({ data, logs: path.join(data, "logs"), downloads: base, resources, version: "1.2.3", languages: ["en-US"] });
  const write = (line: string) => {
    expect(line).not.toContain("\n");
    lines.push(JSON.parse(line) as Line);
  };
  settings = codeSettingsIn(file, (c) => invoke("agent:config", c));
  link = serveApp(
    {
      view: async () => (await invoke("agent:snapshot", {})) as HostView,
      command: (cmd: HostCommand) => invoke("agent:command", cmd),
      call: appCalls(settings, () => ({ server: null, language: null, locale: "en" })),
    },
    write,
  );
  askThrough((m) => {
    write(toLine(m));
    asked.push(m.what);
    const value = replies[m.what];
    link.receive(JSON.stringify({ t: "answer", id: m.id, ...(value === undefined ? { ok: false, error: "no" } : { ok: true, value }) }));
  });
  onWindowMessage((channel, d) => (channel === "agent:reset" ? link.restarted() : link.notice(channel, d)));
  await followLanguage(() => undefined);
  await startServices({ origin: "http://127.0.0.1:9", token: "the-servers-secret" }, { showMain: () => undefined, showSession: () => undefined, onWork: () => undefined });
}, 30_000);
beforeEach(() => {
  lines = lines.filter((l) => l.t === "hello");
  replies = {};
  asked = [];
});
afterAll(() => {
  stopServices();
  vi.unstubAllEnvs();
});

describe("calls", () => {
  it("has every call a window has, except these", () => {
    // Windows and menus are the native app's own; the rest is listed in docs/product/desktop-core.md#what-it-doesnt-do-yet.
    expect([...CALLS].filter((c) => !answers(c)).sort()).toMatchInlineSnapshot(`
      [
        "counting:get",
        "counting:set",
        "shortcuts:set",
        "updates:check",
        "updates:restart",
        "updates:status",
        "updates:whats-new",
        "updates:whats-new-seen",
        "windows:close",
        "windows:look",
        "windows:main",
        "windows:move",
        "windows:new",
        "windows:ready",
        "windows:show",
        "windows:tabs",
      ]
    `);
  });

  it.each(["agent:command", "agent:snapshot", "agent:config", "windows:state", "constructor", "__proto__", ""])("refuses %j", async (channel) => {
    const said = child.said.length;
    expect(await call(channel, { type: "session.stop", id: "s" })).toMatchObject({ ok: false });
    expect(child.said).toHaveLength(said);
  });

  it("gives the models with the app's connections, and says the app has no browser", async () => {
    expect(await call("code:models")).toMatchObject({ ok: true, value: [{ id: "m1" }] });
    expect(child.said[0]).toMatchObject({ t: "init", browser: false });
  });

  it("answers what isn't a message when it has an id, and ignores the rest", async () => {
    expect(await send({ t: "nonsense" })).toMatchObject({ ok: false, error: "Not a protocol message." });
    link.receive("not json");
    link.receive("null");
    expect(lines.filter((l) => l.t === "reply")).toHaveLength(1);
  });
});

it("asks in the app's own dialog before the agent reads a file of the computer", async () => {
  const secret = path.join(base, "outside.txt");
  writeFileSync(secret, "outside words");
  const read = () => call("computer:tool", { name: "read_computer_file", args: { path: secret } });
  for (const answer of [undefined, { button: null, checked: true }, { button: 1, checked: true }]) {
    replies = answer ? { "dialog.message": answer } : {};
    asked = [];
    expect(await read()).toMatchObject({ ok: false });
    expect(asked).toEqual(["dialog.message"]);
  }
  replies = { "dialog.message": { button: 0, checked: false } };
  expect(JSON.stringify(await read())).toContain("outside words");
});

describe("a project", () => {
  it("is opened only through the app's folder dialog", async () => {
    const root = path.join(base, "site");
    mkdirSync(root);
    expect(await call("code:add-project")).toMatchObject({ ok: false });
    replies = { "dialog.open": { paths: [] } };
    expect(await call("code:add-project")).toMatchObject({ ok: true, value: null });
    expect(await call("code:projects")).toMatchObject({ value: [] });
    replies = { "dialog.open": { paths: [root] } };
    // Paths in the call itself are not folders the user picked.
    await call("code:add-project", { root: base, folders: [base] });
    expect(JSON.stringify(await call("code:projects"))).not.toContain(JSON.stringify(base));
    expect(await call("code:add-project")).toMatchObject({ ok: true, value: { root } });
    expect(await call("code:projects")).toMatchObject({ value: [{ root }] });
    expect(asked).toContain("dialog.open");
  });
});

describe("following", () => {
  const event = (seq: number) => link.event({ type: "session.deleted", id: "x", seq } as never);

  it("sends the view, then only the events it hasn't in it", async () => {
    event(3);
    const got = send({ t: "subscribe", since: 0 });
    event(4);
    event(5);
    expect(await got).toMatchObject({ ok: true, value: { snapshot: { seq: 4 } } });
    event(6);
    expect(lines.filter((l) => l.t === "event").map((l) => l.ev!.seq)).toEqual([5, 6]);
  });

  it("says hello again when the process with the sessions starts again, and sends nothing until asked", async () => {
    const hellos = lines.length;
    child.now!.emit("exit", 1);
    await vi.waitFor(() => expect(lines.filter((l) => l.t === "hello")).toHaveLength(hellos + 1));
    event(1);
    expect(lines.filter((l) => l.t === "event")).toHaveLength(0);
    expect(await send({ t: "subscribe", since: 6 })).toMatchObject({ value: { snapshot: { seq: 4 } } });
  });
});

it("carries bytes both ways", () => {
  expect(toLine({ t: "notice", channel: "x", data: { a: new Uint8Array([1, 2]), b: Buffer.from([3]) } })).toBe('{"t":"notice","channel":"x","data":{"a":{"$bytes":"AQI="},"b":{"$bytes":"Aw=="}}}');
});

it("never tells the app the server's own secret", async () => {
  await call("app:info");
  expect(JSON.stringify(lines)).not.toContain("the-servers-secret");
});

describe("settings", () => {
  const sent = () => (child.said as ToHost[]).filter((m) => m.t === "config").at(-1) as unknown;

  it("are checked, kept, and reach the agent before the change is answered", async () => {
    const r = await call("code:set-settings", { settings: { maxSteps: 7, defaultMode: "nonsense" }, skillsOff: ["a", "a", 3], rules: { p1: ["nonsense", "allow command(*)", "deny command(rm *)"] } });
    const now = r.value as HostConfig;
    expect(now).toMatchObject({ settings: { maxSteps: expect.any(Number), defaultMode: "ask" }, skillsOff: ["a"], rules: { p1: ["deny command(rm *)"] } });
    expect(JSON.stringify(sent())).toContain(JSON.stringify(now.settings));
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(JSON.stringify(now)));
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    // What a change doesn't name stays.
    expect((await call("code:set-settings", { settings: { web: false } })).value).toMatchObject({ settings: { web: false }, skillsOff: ["a"], rules: now.rules });
  });

  it("start from the defaults when the file can't be read", () => {
    const broken = path.join(base, "broken.json");
    writeFileSync(broken, "{");
    expect(codeSettingsIn(broken, async () => undefined).get()).toEqual(codeSettingsIn(path.join(base, "none.json"), async () => undefined).get());
    expect(existsSync(path.join(base, "none.json"))).toBe(false);
  });
});
