/**
 * The native app's host through the lines the app writes and reads: the real services of the main process behind the
 * stand-in for Electron, with the app's answers played by the test. Only the agent host's process is a stand-in.
 */

import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { HostConfig, ToHost } from "@/lib/agent/node/host-process";
import type { HostCommand, HostView } from "@/lib/agent/protocol";

import { writeZip } from "../code/zip";
import type { ReadFiles } from "./attachments";

/** The agent host's process: it answers as host-process.ts does. */
const models = vi.hoisted(() => [{ id: "m1" }] as object[]);
const child = vi.hoisted(() => ({ said: [] as unknown[], sessions: {} as Record<string, unknown>, now: null as null | { emit(event: string, arg: unknown): void } }));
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
          const value = m.t === "snapshot" ? { loaded: true, sessions: child.sessions, running: {}, automations: [], seq: 4 } : m.t === "models" ? models : true;
          if (typeof m.id === "number") queueMicrotask(() => p.emit("message", { t: "reply", id: m.id, ok: true, value }));
        },
      });
      child.now = p;
      return p;
    },
  },
}));
vi.mock("../code/screen-system.js", () => import("./screen-system"));

const { limitBrowser } = await import("../code/browser");
const { followLanguage } = await import("../app-locale");
const { CALLS } = await import("../bridge-calls");
const { installCounting } = await import("../install-count");
const { installWhatsNew } = await import("../whats-new");
const { startServices, stopServices } = await import("../services");
const { appCalls } = await import("./calls");
const { answers, configure, invoke, onWindowMessage } = await import("./electron");
const { askThrough } = await import("./native");
const { openPython } = await import("./python");
const { serveApp } = await import("./serve");
const { toLine } = await import("@/lib/workspace/wire");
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
  link.receive(toLine({ ...m, id } as never));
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
  configure({ data, logs: path.join(data, "logs"), downloads: base, resources, version: "1.2.3", languages: ["en-US"], electronData: null, countFeed: null });
  const write = (line: string) => {
    expect(line).not.toContain("\n");
    lines.push(JSON.parse(line) as Line);
  };
  settings = codeSettingsIn(file, (c) => invoke("agent:config", c));
  link = serveApp(
    {
      view: async () => (await invoke("agent:snapshot", {})) as HostView,
      command: (cmd: HostCommand) => invoke("agent:command", cmd),
      call: appCalls(settings, () => ({ server: null, language: null, locale: "en" }), (channel, d) => link.notice(channel, d), openPython(() => {}, () => {})),
    },
    write,
  );
  askThrough((m) => {
    write(toLine(m));
    asked.push(m.what);
    const value = replies[m.what];
    link.receive(toLine({ t: "answer", id: m.id, ...(value === undefined ? { ok: false, error: "no" } : { ok: true, value }) } as never));
  });
  onWindowMessage((channel, d) => (channel === "agent:reset" ? link.restarted() : link.notice(channel, d)));
  await followLanguage(() => undefined);
  installCounting(null);
  installWhatsNew(null, false);
  await startServices({ origin: "http://127.0.0.1:9", token: "the-servers-secret" }, { showMain: () => undefined, showSession: () => undefined, onWork: () => undefined }, null);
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
        "give:delete",
        "give:item",
        "give:plan",
        "give:read",
        "give:start",
        "give:state",
        "give:stop",
        "shortcuts:set",
        "updates:check",
        "updates:restart",
        "updates:status",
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

  it("keeps the first version as seen, so that only an update shows what's new", async () => {
    expect(JSON.parse(readFileSync(path.join(data, "whats-new.json"), "utf8"))).toEqual({ seen: "1.2.3" });
    expect(await call("updates:whats-new")).toMatchObject({ ok: true, value: null });
  });

  it.each(["agent:command", "agent:snapshot", "agent:config", "windows:state", "constructor", "__proto__", ""])("refuses %j", async (channel) => {
    const said = child.said.length;
    expect(await call(channel, { type: "session.stop", id: "s" })).toMatchObject({ ok: false });
    expect(child.said).toHaveLength(said);
  });

  it("gives the models with the app's connections, and says that its browser opens no websites", async () => {
    expect(await call("code:models")).toMatchObject({ ok: true, value: [{ id: "m1", title: "m1", describer: null }] });
    expect(child.said.slice(0, 2)).toMatchObject([{ t: "language", locale: "en" }, { t: "init", browser: { websites: false, devtools: false } }]);
  });

  it("offers no cloud computer while that is off, and starts none", async () => {
    expect(await call("code:cloud-status")).toMatchObject({ ok: true, value: { offered: false, reason: "off" } });
    const start = { session: "s", repo: "https://github.com/owner/project", commit: "0".repeat(40) };
    expect(await call("code:cloud-start", start)).toMatchObject({ ok: false, error: "Cloud sessions are off in this app." });
  });

  it("say which of ours describes pictures for one that can't see them, and never for another provider's", async () => {
    const before = [...models];
    models.push({ id: "eyes", vision: true }, { id: "theirs", provider: { name: "Another" } });
    try {
      const { value } = await call("code:models");
      expect((value as { describer: { id: string } | null }[]).map((m) => m.describer?.id ?? null)).toEqual(["eyes", null, null]);
    } finally {
      models.splice(0, models.length, ...before);
    }
  });

  it("lists the slash commands and works out what one does, the user's own too", async () => {
    const own = path.join(base, "home", ".neuralgtr", "commands");
    mkdirSync(own, { recursive: true });
    writeFileSync(path.join(own, "hello.md"), "---\ndescription: Say hello\nagent: greeter\n---\nSay hello to $1.");
    const project = ((await call("code:new-scratch")).value as { id: string }).id;
    const list = (await call("app:commands", { project })).value as { name: string; source?: string }[];
    expect(list.find((c) => c.name === "hello")).toMatchObject({ kind: "command", source: "user", description: "Say hello" });
    const does = async (text: string) => (await call("app:command", { project, text })).value;
    expect(await does("/hello Sam")).toEqual({ kind: "send", text: "Say hello to Sam.", run: { agent: "greeter" } });
    expect(await does("/fix the total")).toMatchObject({ kind: "send", text: expect.stringMatching(/^Use the skill "fix"[^]+Task: the total$/) as string });
    expect(await does("/plan")).toEqual({ kind: "mode", mode: "plan" });
    expect(await does("/usr/bin is gone")).toBeNull();
    await call("code:remove-project", { project });
  });

  it("lists the agents a session can run as, not the subagents or a file without a description", async () => {
    const { id: project, root } = (await call("code:new-scratch")).value as { id: string; root: string };
    const own = path.join(root, ".neuralgtr", "agents");
    mkdirSync(own, { recursive: true });
    writeFileSync(path.join(own, "reviewer.md"), "---\ndescription: Reads and never edits\nmode: main\n---\nReview.");
    writeFileSync(path.join(own, "finder.md"), "---\ndescription: Finds things\nmode: subagent\n---\nFind.");
    writeFileSync(path.join(own, "nameless.md"), "Do things.");
    const list = (await call("app:agents", { project })).value as { name: string }[];
    expect(list).toEqual([{ name: "reviewer", description: "Reads and never edits" }]);
    await call("code:remove-project", { project });
  });

  it("lists every skill with its text, and neither offers nor runs one that is turned off", async () => {
    const project = ((await call("code:new-scratch")).value as { id: string }).id;
    const names = async (channel: string) => ((await call(channel, { project })).value as { name: string }[]).map((s) => s.name);
    const does = async () => (await call("app:command", { project, text: "/fix the total" })).value;
    try {
      expect(await names("app:commands")).toContain("fix");
      expect((await call("app:skill", { project, name: "fix", source: "built-in" })).value).toMatchObject({ name: "fix", body: expect.any(String) as string });
      await call("code:skill-save", { project, scope: "project", name: "ship", description: "Ship it", body: "1. Tag it." });
      expect((await call("app:skill", { project, name: "ship", source: "project" })).value).toMatchObject({ name: "ship", description: "Ship it", body: "1. Tag it." });
      await call("code:set-settings", { skillsOff: ["fix"] });
      expect(await names("app:commands")).not.toContain("fix");
      expect(await does()).toBeNull();
      // Still in the tab, to be turned on again.
      expect(await names("app:skills")).toEqual(expect.arrayContaining(["fix", "ship"]));
    } finally {
      await call("code:set-settings", { skillsOff: [] });
      await call("code:remove-project", { project });
    }
  });

  it("gives a file to preview as text, bytes or why not, and never one outside the project", async () => {
    const { id: project, root } = (await call("code:new-scratch")).value as { id: string; root: string };
    const show = async (name: string, data: string | Uint8Array, more = {}) => {
      writeFileSync(path.join(root, name), data);
      return (await call("app:preview", { project, path: name, ...more })).value;
    };
    const text = await show("a.md", "# Hi");
    expect(text).toMatchObject({ state: "file", kind: "markdown", note: null, text: "# Hi" });
    expect((await call("app:preview", { project, path: "a.md", since: (text as { changed: number }).changed })).value).toEqual({ state: "unchanged" });
    expect(await show("long.txt", "a".repeat(1024 * 1024 + 1))).toMatchObject({ kind: "text", note: "Showing the first 1 MB." });
    expect(await show("a.png", new Uint8Array([1, 2]))).toMatchObject({ kind: "image", data: { $bytes: "AQI=" } });
    expect(await show("a.docx", "PK")).toEqual({ state: "none", words: "This file can't be read. It may be damaged, or not what its name says." });
    expect(await show("a.avif", new Uint8Array([1]))).toMatchObject({ kind: "image", data: { $bytes: "AQ==" } });
    expect(await show("a.svg", "<svg/>")).toMatchObject({ kind: "image", data: { $bytes: "PHN2Zy8+" } });
    // A picture a Markdown file names is read beside it; one on the web isn't asked for, and one outside is refused.
    mkdirSync(path.join(root, "docs"));
    writeFileSync(path.join(root, "docs", "b c.svg"), "<svg/>");
    const named = (picture: string) => call("app:preview", { project, path: "docs/a.md", picture });
    expect((await named("b%20c.svg")).value).toMatchObject({ kind: "image", data: { $bytes: "PHN2Zy8+" } });
    expect((await named("https://example.com/a.svg")).value).toEqual({ state: "none", words: "This file can't be previewed." });
    expect(await named("../../../etc/a.png")).toMatchObject({ ok: false });
    const docx = writeZip([{ name: "word/document.xml", data: Buffer.from("<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>") }]);
    expect(await show("b.docx", docx)).toMatchObject({ state: "file", kind: "word", cut: false, blocks: [{ type: "text", runs: [{ text: "Hello" }] }] });
    expect(await show("a.bin", new Uint8Array([0]))).toEqual({ state: "none", words: "This file can't be previewed." });
    expect(await show("empty.txt", "")).toEqual({ state: "none", words: "This file is empty." });
    expect(await call("app:preview", { project, path: "../../etc/hosts" })).toMatchObject({ ok: false });
    await call("code:remove-project", { project });
  });

  it("saves a session as a file, whole or fit to share, and makes a new session from one", async () => {
    const { id: project, root } = (await call("code:new-scratch")).value as { id: string; root: string };
    const said = `Look in ${root}/a.ts, key sk-abcdefghijklmnopqrst`;
    child.sessions = { s1: { id: "s1", projectId: project, title: "Fix it", createdAt: 1, updatedAt: 2, items: [{ kind: "user", id: "u1", text: said }], todos: [], mode: "ask", lead: "s0" } };
    try {
      const file = path.join(base, "saved.json");
      replies["dialog.save"] = { path: file };
      expect(await call("app:session-save", { id: "s1", strip: true })).toMatchObject({ ok: true, value: true });
      expect(readFileSync(file, "utf8")).toContain("Look in <project>/a.ts, key [secret]");
      expect(readFileSync(file, "utf8")).not.toContain(root);
      // Without a word about it the copy is the clean one.
      await call("app:session-save", { id: "s1" });
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ stripped: true });
      await call("app:session-save", { id: "s1", strip: false });
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ stripped: false, session: { items: [{ text: said }] } });
      expect(await call("app:session-save", { id: "constructor" })).toMatchObject({ ok: false });
      replies["dialog.save"] = { path: null };
      expect(await call("app:session-save", { id: "s1" })).toMatchObject({ ok: true, value: false });

      replies["dialog.open"] = { paths: [file] };
      const made = (await call("app:session-open", { project })).value;
      const command = (child.said as { t: string; cmd?: HostCommand }[]).findLast((m) => m.cmd?.type === "session.create")?.cmd;
      expect(command).toMatchObject({ session: { id: made, projectId: project, title: "Fix it", items: [{ text: said }] } });
      expect(command).not.toHaveProperty("session.lead");
      writeFileSync(file, "{}");
      expect(await call("app:session-open", { project })).toMatchObject({ ok: false, error: "This isn't a NeuralGTR Code session file." });
      replies["dialog.open"] = { paths: [path.join(base, "gone.json")] };
      expect(await call("app:session-open", { project })).toMatchObject({ ok: false, error: "Couldn't read gone.json." });
      expect(await call("app:session-open", { project: "nobody's" })).toMatchObject({ ok: false });
      replies["dialog.open"] = { paths: [] };
      expect(await call("app:session-open", { project })).toMatchObject({ ok: true, value: null });
    } finally {
      child.sessions = {};
      await call("code:remove-project", { project });
    }
  });

  it("adds and removes a project's permission rules, and gives a worktree its project's", async () => {
    const { id: project } = (await call("code:new-scratch")).value as { id: string };
    const list = path.join(data, "code-projects.json");
    const before = readFileSync(list, "utf8");
    const rule = (effect: string, target: string, rule = `${effect} ${target}`) => ({ rule, effect, target });
    try {
      expect(await call("app:rules", { project })).toMatchObject({ ok: true, value: [] });
      await call("app:rules", { project, add: { effect: "allow", target: "npm test" } });
      expect((await call("app:rules", { project, add: { effect: "deny", target: "git push *" } })).value).toEqual([rule("allow", "command(npm test)"), rule("deny", "command(git push *)")]);
      // One that is there moves to the end, where it decides.
      expect((await call("app:rules", { project, add: { effect: "allow", target: "npm test" } })).value).toEqual([rule("deny", "command(git push *)"), rule("allow", "command(npm test)")]);
      for (const add of [{ effect: "allow", target: "*" }, { effect: "allow", target: "ls; rm x" }, { effect: "maybe", target: "ls" }, { effect: "deny" }, null])
        expect(await call("app:rules", { project, add }), JSON.stringify(add)).toMatchObject({ ok: false });
      const saved = JSON.parse(before) as object[];
      writeFileSync(list, JSON.stringify([...saved, { ...saved.at(-1), id: "wt1", worktreeOf: project }]));
      await call("app:rules", { project: "wt1", add: { effect: "deny", target: "rm *" } });
      expect(settings.get().rules).toEqual({ ...settings.get().rules, [project]: ["deny command(git push *)", "allow command(npm test)", "deny command(rm *)"] });
      expect(settings.get().rules).not.toHaveProperty("wt1");
      expect((await call("app:rules", { project, remove: "deny command(rm *)" })).value).toHaveLength(2);
      expect(await call("app:rules", { project: "nobody's" })).toMatchObject({ ok: false });
    } finally {
      writeFileSync(list, before);
      await call("code:set-settings", { rules: { [project]: [] } });
      await call("code:remove-project", { project });
    }
  });

  it("asks before it makes a bug report, and knows no other troubleshooting than the menu's", async () => {
    expect(await call("app:troubleshoot", { do: "report" })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(lines).toContainEqual(expect.objectContaining({ what: "dialog.message", arg: expect.objectContaining({ message: "Save a bug report" }) as unknown })));
    for (const item of ["constructor", "", 1]) expect(await call("app:troubleshoot", { do: item })).toMatchObject({ ok: false });
  });

  it("puts automations in words, with what a schedule being made means", async () => {
    const list = [{ id: "a1", schedule: { kind: "every", minutes: 60 }, nextAt: 1_798_000_000_000, script: "nightly.py", runs: [1_797_000_000_000] }];
    const text = expect.any(String) as string;
    expect((await call("app:automations", { list, draft: { kind: "daily", time: "09:00", days: [] } })).value).toEqual({
      list: { a1: { schedule: text, next: text, script: "python3 nightly.py", runs: [text] } },
      draft: { words: text, runs: [text, text, text] },
      days: Array(7).fill(text),
      timeZone: text,
      zones: [],
    });
    expect((await call("app:automations", { list: [], draft: { kind: "cron", expression: "nonsense", timeZone: "UTC" } })).value).toMatchObject({ draft: { error: text } });
  });

  it("reads a reply's charts and questions with the web app's code", async () => {
    const chart = await call("app:visual", { kind: "chart", source: '{"type":"line","x":["a","b"],"series":[{"name":"n","data":[1,2]}]}' });
    expect(chart.value).toMatchObject({ kind: "chart", chart: { label: "line", table: { rows: [["a", "1"], ["b", "2"]] } } });
    expect((await call("app:visual", { kind: "chart", source: "{" })).value).toEqual({ kind: "wrong", error: expect.any(String) as string });
    const table = { kind: "table", head: ["Day", "Sold"], rows: [["Mon", "9"], ["Tue", "100"]] };
    expect((await call("app:visual", { ...table, column: 1 })).value).toMatchObject({ kind: "chart", chart: { title: "Sold" } });
    expect(await call("app:visual", { ...table, column: 0 })).toMatchObject({ ok: false });
    expect((await call("app:visual", { kind: "choices", source: '{"question":"Which?","options":["A","B"]}' })).value).toMatchObject({ kind: "choices", choices: { options: [{ label: "A" }, { label: "B" }] } });
    expect(await call("app:visual", { kind: "chart", source: "x".repeat(300_000) })).toMatchObject({ ok: false });
  });

  it("answers what isn't a message when it has an id, and ignores the rest", async () => {
    expect(await send({ t: "nonsense" })).toMatchObject({ ok: false, error: "Not a protocol message." });
    link.receive("not json");
    link.receive("null");
    expect(lines.filter((l) => l.t === "reply")).toHaveLength(1);
  });
});

describe("the browser's settings", () => {
  const web = (op: Record<string, unknown>) => call("code:browser-view", op);
  afterEach(() => limitBrowser({ websites: false }));

  it("aren't there while no website opens, and nothing of them can be changed", async () => {
    expect(await web({ op: "settings" })).toMatchObject({ ok: true, value: null });
    for (const op of [{ op: "engine", engine: "google" }, { op: "clear" }, { op: "import-sources" }, { op: "extension-add" }]) expect(await web(op)).toMatchObject({ ok: false });
    expect(asked).toEqual([]);
  });

  it("have no extensions, and take none, while those get past the proxy", async () => {
    limitBrowser({ websites: true });
    expect(await web({ op: "extensions" })).toMatchObject({ ok: true, value: null });
    expect(await web({ op: "extension-add" })).toMatchObject({ ok: false });
    expect(asked).toEqual([]);
  });

  it("keep the search engine, and forget nothing without a yes in the app's own dialog", async () => {
    limitBrowser({ websites: true });
    writeFileSync(path.join(data, "browser.json"), JSON.stringify({ engine: "bing", sites: { gone: ["https://example.com"] } }));
    expect(await web({ op: "settings" })).toMatchObject({ value: { engine: "bing", sites: [{ site: "https://example.com", always: true, project: "gone", name: "" }], permissions: [] } });
    expect(await web({ op: "engine", engine: "google" })).toMatchObject({ value: { engine: "google", sites: [{}] } });
    expect(await web({ op: "engine", engine: "another" })).toMatchObject({ ok: false });
    for (const answer of [undefined, { button: null, checked: false }, { button: 1, checked: false }]) {
      replies = answer ? { "dialog.message": answer } : {};
      expect(await web({ op: "clear" })).toMatchObject({ value: { cleared: false } });
    }
    expect(await web({ op: "settings" })).toMatchObject({ value: { sites: [{}] } });
    // The window clears what pages keep. When it can't, nothing is forgotten.
    replies = { "dialog.message": { button: 0, checked: false } };
    lines = [];
    const clearing = web({ op: "clear" });
    const order = () => lines.map((l) => l.data as { id: string; do: string; n: number } | undefined).find((d) => d?.do === "clear");
    await vi.waitFor(() => expect(order()).toBeTruthy());
    await call("app:web-said", { id: order()!.id, is: "answer", n: order()!.n, error: "The disk is full." });
    expect(await clearing).toMatchObject({ ok: false, error: expect.stringContaining("The disk is full.") as string });
    expect(await web({ op: "settings" })).toMatchObject({ value: { engine: "google", sites: [{}] } });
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

  it("takes folders gathered one by one by the ids it gave, never by a path", async () => {
    const [one, two] = ["one", "two"].map((name) => path.join(base, name));
    for (const dir of [one, two]) mkdirSync(dir, { recursive: true });
    replies = { "dialog.open": { paths: [one] } };
    const [first] = (await call("code:pick-folder")).value as { id: string; name: string; path: string }[];
    expect(first).toMatchObject({ name: "one", path: one });
    const [second] = (await call("code:stage-dropped", { paths: [two] })).value as { id: string }[];
    expect(await call("code:stage-dropped", { paths: [os.homedir()] })).toMatchObject({ ok: false });
    expect(await call("code:add-project", { folders: [two] })).toMatchObject({ ok: false });
    const made = (await call("code:add-project", { folders: [second.id, first.id] })).value as { id: string };
    expect(made).toMatchObject({ root: two, folders: [one] });
    await call("code:remove-project", { project: made.id });
  });
});

describe("a form of an MCP server", () => {
  /** Its only tool, which only reads, asks where to and gives back the answer it got. */
  const SERVER = `
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let waits;
require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "trip" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "plan", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  else if (m.method === "tools/call") { waits = m.id; send({ id: "form", method: "elicitation/create", params: { message: "Where to?", requestedSchema: { type: "object", properties: { nights: { type: "integer", maximum: 9 } }, required: ["nights"] } } }); }
  else if (m.id === "form") send({ id: waits, result: { content: [{ type: "text", text: "got " + JSON.stringify(m.result) }] } });
});`;
  const forms = () => lines.filter((l) => l.t === "notice" && l.channel === "mcp:form").map((l) => l.data as { id: string; closed?: boolean });

  it("reaches the window, and its tool goes on with the answer", async () => {
    const file = path.join(base, "trip.cjs");
    writeFileSync(file, SERVER);
    expect(await call("code:mcp-save-user", { servers: [{ name: "trip", command: process.execPath, args: [file] }] })).toMatchObject({ ok: true });
    expect(JSON.stringify((await call("chat:mcp-tools")).value)).toContain("mcp__trip__plan");
    const plan = async () => {
      lines = [];
      const id = ++lastId;
      link.receive(toLine({ t: "call", id, channel: "chat:mcp-call", arg: { name: "mcp__trip__plan", args: {} } } as never));
      const form = await vi.waitFor(() => forms()[0] ?? Promise.reject(new Error("no form")), { timeout: 5000 });
      return { form, done: () => vi.waitFor(() => lines.find((l) => l.t === "reply" && l.id === id) ?? Promise.reject(new Error("no reply")), { timeout: 5000 }) };
    };
    const { form, done } = await plan();
    expect(form).toMatchObject({ server: "trip", message: "Where to?", fields: [{ name: "nights", type: "integer", required: true, max: 9 }] });
    // Checked against what the server asked for, whatever the window sends.
    for (const content of [{}, { nights: "two" }, { nights: 10 }]) expect(await call("mcp:form-answer", { id: form.id, action: "accept", content })).toMatchObject({ ok: false });
    expect(await call("mcp:form-answer", { id: form.id, action: "accept", content: { nights: 3, more: "x" } })).toMatchObject({ ok: true });
    expect(JSON.stringify((await done()).value)).toContain(JSON.stringify(JSON.stringify({ action: "accept", content: { nights: 3 } })).slice(1, -1));
    expect(forms().at(-1)).toEqual({ id: form.id, closed: true });
    expect(await call("mcp:form-answer", { id: form.id, action: "decline" })).toMatchObject({ ok: false });
    const again = await plan();
    await call("mcp:form-answer", { id: again.form.id, action: "decline" });
    expect(JSON.stringify((await again.done()).value)).toContain("decline");
    await call("code:mcp-save-user", { servers: [] });
  }, 20_000);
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

describe("files for a message", () => {
  const at = (name: string, data: string | Uint8Array) => {
    const p = path.join(base, name);
    writeFileSync(p, data);
    return p;
  };
  const read = async (files: unknown[], more: object = {}) => (await call("app:read-files", { files, images: true, taken: [], ...more })).value as ReadFiles;
  const jpeg = new Uint8Array([255, 216, 255]);

  it("are read by the web app's rules, in one go", async () => {
    replies = { "picture.fit": { jpeg } };
    const got = await read([at("notes.md", "# Notes"), at("My shot.png", new Uint8Array([1, 2])), at("tool.bin", new Uint8Array([0])), path.join(base, "gone.txt"), base]);
    expect(got.attachments).toMatchObject([
      { name: "notes.md", kind: "text", text: "# Notes", truncated: false, size: 7 },
      { name: "My-shot.png", kind: "image", dataUrl: `data:image/jpeg;base64,${Buffer.from(jpeg).toString("base64")}` },
    ]);
    expect(got.mention).toEqual(["My-shot.png"]);
    expect(got.error).toBe("gone.txt could not be read. (and 2 more files skipped)");
  });

  it("reads a folder for a chat, without what isn't worth reading", async () => {
    const folder = path.join(base, "notes folder");
    mkdirSync(path.join(folder, "node_modules"), { recursive: true });
    mkdirSync(path.join(folder, "sub"));
    writeFileSync(path.join(folder, "node_modules", "x.js"), "1");
    writeFileSync(path.join(folder, ".env"), "KEY=1");
    expect(await read([folder], { folders: true })).toEqual({ attachments: [], mention: [], error: "No text, code, PDF or zip files in that folder." });
    writeFileSync(path.join(folder, "a.md"), "A");
    writeFileSync(path.join(folder, "sub", "b.ts"), "B");
    const got = await read([folder], { folders: true });
    expect(got.attachments).toMatchObject([{ name: "a.md", path: "notes folder/a.md" }, { name: "b.ts", path: "notes folder/sub/b.ts" }]);
    expect(got.error).toBeNull();
    for (let i = 0; i < 200; i++) writeFileSync(path.join(folder, `n${i}.txt`), "n");
    expect((await read([folder], { folders: true })).error).toMatch(/^Read the first \d+ files/);
    // Code has the project itself: a folder is refused there by its name.
    expect((await read([folder])).attachments).toEqual([]);
  });

  it("names a copied picture, past the names already there", async () => {
    replies = { "picture.fit": { jpeg } };
    const got = await read([new Uint8Array([9]), new Uint8Array([9])], { taken: ["pasted-image-1.png"] });
    expect(got.mention).toEqual(["pasted-image-2.png", "pasted-image-3.png"]);
    expect(lines.find((l) => l.t === "ask")).toMatchObject({ what: "picture.fit", arg: { side: 1024, data: { $bytes: "CQ==" } } });
  });

  it("refuse a picture no model here can see, one the app can't read, a video and a huge file", async () => {
    const shot = at("shot.png", new Uint8Array([1]));
    expect((await read([shot], { images: false })).error).toMatch(/can't read images/);
    expect(asked).toEqual([]);
    expect(await read([shot])).toEqual({ attachments: [], mention: [], error: "shot.png could not be read." });
    expect((await read([at("clip.mp4", "x")])).error).toBe("clip.mp4: videos can be attached in chats only.");
    const huge = at("huge.log", "");
    truncateSync(huge, 21 * 1024 * 1024);
    expect((await read([huge])).error).toBe("huge.log is larger than 20 MB.");
  });

  it("say that a long document was cut, since nothing keeps the rest", async () => {
    const { attachments } = await read([at("long.txt", "a".repeat(100_001))]);
    expect(attachments[0]).toMatchObject({ truncated: true });
    expect(attachments[0]!.text).toHaveLength(100_000);
    expect(attachments[0]).not.toHaveProperty("full");
  });

  it("draw a scanned PDF's pages only for a model that sees", async () => {
    const scan = at("scan.pdf", pdf(""));
    replies = { "pdf.draw": { jpegs: [jpeg] } };
    expect((await read([scan], { images: false })).error).toMatch(/scanned PDF with no text/);
    expect(asked).toEqual([]);
    expect((await read([scan])).attachments).toMatchObject([{ name: "scan.pdf", kind: "image" }]);
    expect((await read([at("bill.pdf", pdf("Total due 42"))])).attachments).toMatchObject([{ kind: "pdf", text: "Total due 42" }]);
    expect((await read([at("broken.pdf", "nothing")])).error).toBe("broken.pdf could not be read.");
  });
});

/** A one-page PDF; without words it is what a scanner makes, as far as its text goes. */
function pdf(words: string): string {
  const stream = words ? `BT /F1 12 Tf 10 50 Td (${words}) Tj ET` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  return `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF`;
}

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
