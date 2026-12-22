import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";
import { insertMentions, mentionParts, removeMention } from "@/lib/chat/image-mentions";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { sessionActivity } from "./activity";
import { DEFAULT_CODE_SETTINGS } from "./code-settings";
import { diffLines, diffStats, hunks, newLineNumbers, splitUnifiedDiff } from "./diff";
import { displayPath } from "./files";
import { createHost, type HostEnv } from "./host";
import type { AgentItem, Todo, ToolStatus } from "./loop";
import { applyEvent, COMMAND_TYPES, emptyView, type CodeSession, type HostCommand, type HostEvent, type HostView, type RunContext, type RunView } from "./protocol";
import { createClient, type Transport } from "./sdk";
import { searchSessions } from "./session-search";
import { transition, type SessionTabs, type TabsEvent } from "./session-tabs";
import { cleanTerminalText, pushHistory, shortCwd, terminalKeyBytes, trimOutput } from "./terminal";
import { teamOrder } from "./team";
import { lookupsState, transcriptEntries } from "./transcript";
import { parseClientMessage, serveHost, type ClientMessage, type ServerMessage } from "./wire";

/**
 * Records what the native app's Rust core (app/, docs/product/desktop-core.md#tests) is checked against: the real host's
 * messages as JSON text and what the TypeScript code makes of them. The files in app/fixtures/ are committed. This test
 * fails when the code here no longer gives them, and the Rust tests fail when the Rust code reads them differently, so
 * the two can't drift apart. After a change on purpose: `npx vitest run src/lib/agent/app-fixtures.test.ts -u`, then
 * `cargo test` in app/.
 */
const fixture = (name: string) => path.resolve(import.meta.dirname, "../../../../app/fixtures", name);
/** One value per line of the outer list, so a change shows as the lines it touches. */
const lines = (rows: readonly unknown[]) => `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

beforeEach(() => {
  // The same ids and times on every run.
  let now = Date.UTC(2026, 0, 1);
  let n = 0;
  vi.spyOn(Date, "now").mockImplementation(() => (now += 60));
  vi.spyOn(Math, "random").mockImplementation(() => (n = (n + 0.137) % 1));
});
afterEach(() => vi.restoreAllMocks());

const project: CodeProject = { id: "p1", name: "site", root: "/site", network: true, addedAt: 1 };
const ctx: RunContext = { project, model: "m1", contextTokens: 32_000, sandbox: false, platform: "linux" };
const session = (over: Partial<CodeSession> = {}): CodeSession => ({ id: "s1", projectId: "p1", title: "New session", createdAt: 1, updatedAt: 1, items: [], todos: [], mode: "ask", ...over });

type Step = { think?: string[]; say?: string[]; call?: { name: string; args: unknown }; fail?: string };

function host(steps: Step[], kept: CodeSession[] = []) {
  const env: HostEnv = {
    call: async <T>(channel: string) => {
      const answers: Record<string, unknown> = {
        "code:checkpoint": "snap1",
        "code:tool": { output: "12 passed", exitCode: 0 },
        "code:custom": { skills: [], commands: [] },
        "code:mcp-tools": { servers: [] },
        "code:background-ended": [],
        "code:nested-instructions": [],
        "code:hooks-turn-end": { feedback: null, notes: [] },
      };
      return (answers[channel] ?? null) as T;
    },
    complete: async (_body, h: StreamHandlers) => {
      const step = steps.shift() ?? { say: ["Nothing left."] };
      for (const t of step.think ?? []) h.onReasoning?.(t);
      for (const t of step.say ?? []) h.onDelta(t);
      if (step.fail) throw new Error(step.fail);
      const call = step.call && { id: `call${steps.length}`, name: step.call.name, arguments: JSON.stringify(step.call.args) };
      if (call) h.onToolCallDelta?.([{ ...call, arguments: call.arguments.slice(0, -4) }]);
      h.onFinish(call ? null : "stop", { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 }, call ? [call] : []);
    },
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => undefined },
    store: { loadAll: async () => kept, put: async () => {}, delete: async () => {} },
  };
  return createHost(env);
}

/** A client joined to a host by JSON text, with everything that crosses written down. */
function join(client: ReturnType<typeof createClient> | null, h: ReturnType<typeof createHost>, log: unknown[]) {
  const listeners = new Set<(m: ServerMessage) => void>();
  const early: ServerMessage[] = [];
  const conn = serveHost(h, (m) => {
    const text = JSON.stringify(m);
    log.push({ host: text });
    const copy = JSON.parse(text) as ServerMessage;
    if (listeners.size) for (const fn of listeners) fn(copy);
    else early.push(copy);
  });
  const transport: Transport = {
    send: (m: ClientMessage) => {
      log.push({ client: plain(m) });
      conn.receive(JSON.stringify(m));
    },
    onMessage: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { client: client ?? createClient(transport), transport, conn };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (ok: () => boolean) => {
  for (let k = 0; k < 500 && !ok(); k++) await tick();
  expect(ok()).toBe(true);
};

it("records a whole session: every message and the view after it", async () => {
  const h = host(
    [
      { think: ["Let me ", "look."], call: { name: "update_todos", args: { todos: [{ content: "Run the tests", status: "in_progress" }] } } },
      { say: ["I'll run ", "the **tests**."], call: { name: "run_command", args: { command: "npm test" } } },
      { say: ["All 12 ", "pass. ", "Zażółć 🎉"] },
      { fail: "The model is down." },
    ],
    [session({ id: "old", title: "Kept from before", updatedAt: 5, items: [{ kind: "user", id: "u0", text: "hi", at: 2 }] })],
  );
  const log: unknown[] = [];
  const { client } = join(null, h, log);
  await client.connect();
  log.push({ view: client.view() });
  client.onChange((view) => log.push({ view }));
  // The title is cut to 60 units, here through the middle of an emoji.
  const text = `Run the tests${"!".repeat(46)}🎉 please`;
  await client.command({ type: "session.create", session: session() });
  const turn = client.command({ type: "session.send", id: "s1", text, ctx });
  await until(() => !!client.view().running.s1?.pending);
  await client.command({ type: "session.steer", id: "s1", text: "Then stop.", queue: true });
  await client.command({ type: "session.answer", id: "s1", approval: "once" });
  await turn;
  await until(() => !client.view().running.s1);
  await client.command({ type: "session.set", id: "s1", set: { title: "Tests", archived: true } });
  await client.command({ type: "session.delete", id: "old" });
  await client.command({ type: "session.redo", id: "gone", project }).catch(() => undefined);
  await tick();
  expect(client.view().sessions.s1.items.map((it) => it.kind)).toContain("error");
  await expect(lines(log)).toMatchFileSnapshot(fixture("session.json"));
});

it("records a client that comes back: the missed events, then a host that started again", async () => {
  const log: unknown[] = [];
  const h = host([{ say: ["One."] }]);
  const first = join(null, h, log);
  const { client } = first;
  await client.connect();
  await client.command({ type: "session.create", session: session() });
  first.conn.close();
  log.push({ dropped: true, view: client.view() });
  await h.handle({ type: "session.send", id: "s1", text: "Go on without me", ctx });
  const second = join(client, h, log);
  await client.connect(second.transport);
  log.push({ dropped: true, view: client.view() });
  await expect(lines(log)).toMatchFileSnapshot(fixture("reconnect.json"));
});

it("records the edges of folding events", async () => {
  const say = (id: string, text: string): AgentItem => ({ kind: "assistant", id, text, calls: [], at: 1 });
  const s = session({ items: [say("a", "one"), say("b", "two"), say("c", "three")], model: "m1", branch: "ngtr/x" });
  const wide = { ...session({ id: "s2" }), later: { added: true }, items: [{ kind: "hologram", id: "h", depth: 3 }, { ...say("a", "x"), sparkle: 1 }] } as unknown as CodeSession;
  const events: HostEvent[] = [
    { type: "session.changed", seq: 1, id: "unknown", change: { title: "nobody" } },
    { type: "session.put", seq: 2, session: s },
    { type: "sessions.loaded", seq: 3, sessions: [session({ title: "an older copy" }), session({ id: "s0" })] },
    { type: "session.changed", seq: 4, id: "s1", change: { updatedAt: 9 }, items: { from: 2, items: [say("c", "three and more")] } },
    // Again, and one from before: nothing happens.
    { type: "session.changed", seq: 4, id: "s1", change: { title: "again" } },
    { type: "session.deleted", seq: 3, id: "s1" },
    { type: "session.changed", seq: 5, id: "s1", change: {}, items: { from: 1, items: [] } },
    { type: "session.changed", seq: 6, id: "s1", change: {}, items: { from: 40, items: [say("z", "past the end")] } },
    { type: "session.changed", seq: 7, id: "s1", change: { todos: [{ content: "x", status: "pending" }], mode: "plan", workMode: "auto-edit", goal: { status: "working", objective: "o", round: 1, quiet: 0 } } },
    { type: "run.changed", seq: 8, id: "s1", run: { pending: { toolId: "t" }, queue: [{ kind: "user", id: "q", text: "later", at: 1, queued: true }] } },
    { type: "run.changed", seq: 9, id: "s2", run: null },
    // Events are left out for some clients, so a gap is normal.
    { type: "session.put", seq: 20, session: wide },
    { type: "session.changed", seq: 21, id: "s2", change: { projectMap: { text: "map", compaction: null } } },
    { type: "session.changed", seq: 22, id: "s2", change: { goal: null, model: null } },
    { type: "session.put", seq: 23, session: session({ title: "put again", items: [] }) },
    { type: "session.deleted", seq: 24, id: "s1" },
    { type: "session.deleted", seq: 25, id: "never" },
  ];
  let view: HostView = emptyView();
  const rows = events.map((ev) => {
    const before = view;
    view = applyEvent(view, ev);
    return { event: ev, changed: view !== before, view };
  });
  await expect(lines(rows)).toMatchFileSnapshot(fixture("fold.json"));
});

it("records one of every command", async () => {
  const id = "s1";
  const all: { [T in HostCommand["type"]]?: Extract<HostCommand, { type: T }> } = {
    "session.create": { type: "session.create", session: session({ computer: true }) },
    "session.delete": { type: "session.delete", id },
    "session.set": { type: "session.set", id, set: { title: "t", model: "m", variant: "deep", agent: "", computer: false, mode: "full-auto", unread: false, archived: true, local: true } },
    "session.cloud": { type: "session.cloud", id, cloud: { repo: "o/r", commit: "abc" } },
    "session.send": {
      type: "session.send",
      id,
      text: "go",
      ctx: { ...ctx, modelInfo: { id: "m1", context_length: 32_000 }, workspace: { name: "w", instructions: "", memories: [] } },
      attachments: [{ id: "a", name: "a.png", size: 3, kind: "image", text: "", truncated: false, dataUrl: "data:image/png;base64,AAAA" }],
      command: "/go",
      goal: true,
      run: { agent: "x", model: "m#deep", subagent: true },
    },
    "session.steer": { type: "session.steer", id, text: "left", queue: true },
    "session.stop": { type: "session.stop", id },
    "session.stop-subagent": { type: "session.stop-subagent", id, toolId: "t" },
    "session.mcp-app-call": { type: "session.mcp-app-call", id, toolId: "t", tool: "buy", args: { n: 1 } },
    "session.answer": { type: "session.answer", id, approval: "always" },
    "session.approve-plan": { type: "session.approve-plan", id, ctx },
    "session.rewind": { type: "session.rewind", id, itemId: "i", project, restore: "conversation" },
    "session.redo": { type: "session.redo", id, project },
    "session.compact": { type: "session.compact", id, ctx },
    "sessions.import": { type: "sessions.import", sessions: [session()] },
    "automation.save": { type: "automation.save", automation: { name: "n", prompt: "p", ctx, mode: "ask", schedule: { kind: "every", minutes: 60 }, enabled: true } },
    "automation.delete": { type: "automation.delete", id: "a1" },
    "automation.run": { type: "automation.run", id: "a1" },
    "workspaces.set": { type: "workspaces.set", workspaces: { p1: { name: "w", instructions: "i", memories: ["m"] } } },
  };
  expect(new Set(Object.keys(all))).toEqual(COMMAND_TYPES);
  const messages = Object.values(all).map((cmd, i) => ({ t: "command", id: i + 1, cmd }));
  for (const m of messages) expect(parseClientMessage(JSON.stringify(m))).toEqual(m);
  await expect(lines(messages)).toMatchFileSnapshot(fixture("commands.json"));
});

const tool = (id: string, name: string, status: ToolStatus = "done", args: Record<string, unknown> = {}, over: object = {}): AgentItem => ({ kind: "tool", id, callId: id, name, args, status, output: "", ...over });
const said = (id: string, text: string, over: object = {}): AgentItem => ({ kind: "assistant", id, text, calls: [], at: 0, ...over });
const typed = (id: string, text: string): AgentItem => ({ kind: "user", id, text, at: 0 });
const checkpoint: AgentItem = { kind: "checkpoint", id: "k", snapshot: "s", at: 0, label: "x" };

it("records transcripts as rows", async () => {
  // Every tool there is a rule for, and some there isn't: a run of each two shows which ones fold.
  const names = "run_command read_file read_files outline list_dir glob grep git_status git_diff git_log git_blame search_sessions read_output read_background read_terminal read_computer_file list_computer_dir web_search fetch_url update_todos skill edit_file multi_edit write_file apply_patch start_background run_terminal git_commit task propose_plan ask_user show_artifact mcp__x__y new_tool".split(" ");
  const cases: AgentItem[][] = [
    [],
    [typed("u", "fix it"), said("a1", ""), tool("r1", "read_file"), said("a2", ""), tool("g1", "grep"), tool("e1", "edit_file")],
    [tool("c1", "run_command"), said("a", " \n"), tool("c2", "run_command", "error"), checkpoint, tool("c3", "run_command", "running")],
    [tool("r1", "read_file"), tool("c1", "run_command", "waiting"), tool("r2", "read_file", "denied"), tool("r3", "read_file", "stopped")],
    [tool("r1", "read_file"), said("a", "Found it."), tool("r2", "read_file")],
    [tool("r1", "read_file"), said("a", "", { streaming: true })],
    [tool("r1", "read_file"), said("a", "", { reasoning: "hm" }), tool("r2", "read_file"), said("b", "", { reasoning: " " })],
    [checkpoint, tool("r1", "read_file"), checkpoint],
    ...names.map((name) => [tool("x", name), tool("y", name)]),
  ];
  const rows = cases.map((items) => ({
    items,
    rows: transcriptEntries(items).map((e) => (e.kind === "item" ? { item: e.index } : { quiet: e.id, calls: e.tools.map((t) => t.id), failed: lookupsState(e.tools).failed, running: lookupsState(e.tools).running !== null })),
  }));
  await expect(lines(rows)).toMatchFileSnapshot(fixture("transcripts.json"));
});

it("records what sessions are doing, and their order in a list", async () => {
  const run: RunView = { pending: null, queue: [] };
  const todos: Todo[] = [
    { content: "a", status: "completed" },
    { content: "b", status: "in_progress" },
  ];
  const cases: { items: AgentItem[]; todos?: Todo[]; run?: RunView }[] = [
    { items: [] },
    { items: [], run },
    { items: [said("a", "Done.")] },
    { items: [said("a", "Done.")], todos },
    { items: [], todos, run },
    { items: [{ kind: "error", id: "e", text: "The model is down." }] },
    { items: [{ kind: "plan", id: "p", plan: "1.", status: "proposed" }] },
    { items: [{ kind: "plan", id: "p", plan: "1.", status: "approved" }] },
    { items: [tool("q", "ask_user")] },
    { items: [tool("t", "run_command", "waiting", { command: "npm test" })], run: { ...run, pending: { toolId: "t" } } },
    { items: [tool("t", "run_command", "running", { command: "npm test" })], todos, run },
    { items: [tool("t", "task", "running", { description: "look" }, { sub: [tool("i", "read_file", "running", { path: "a.ts" }), tool("j", "grep", "done", { pattern: "x" })] })], run },
    { items: [typed("u", "x"), said("a", "", { streaming: true })], run },
    { items: [typed("u", "x"), said("a", "Hel", { streaming: true })], run },
    { items: [said("a", "", { streaming: true, drafting: { name: "write_file", path: "b.ts", chars: 9 } })], run },
    { items: [said("a", "", { streaming: true, drafting: { name: "git_commit", chars: 9 } })], run },
    { items: [tool("t", "run_command", "running", { command: "sleep 9" }), typed("u", "x")], run },
    { items: [{ kind: "compaction", id: "c", at: 0, status: "running", text: "", steps: 3 }, said("a", "Hel", { streaming: true })], run },
  ];
  const doing = cases.map((c) => {
    const a = sessionActivity(c.items, c.todos ?? [], { running: !!c.run, waiting: !!c.run?.pending });
    return { session: session({ items: c.items, todos: c.todos ?? [] }), run: c.run ?? null, ...a };
  });
  await expect(lines(doing)).toMatchFileSnapshot(fixture("activity.json"));

  const at = (id: string, updatedAt: number, over: Partial<CodeSession> = {}) => session({ id, updatedAt, ...over });
  const all = [at("a", 5), at("b", 9), at("h1", 7, { lead: "a" }), at("c", 5), at("h2", 8, { lead: "a" }), at("h3", 6, { lead: "gone" }), at("old", 20, { archived: true }), at("p2", 30, { projectId: "p2" })];
  const latest = [...all].sort((x, y) => y.updatedAt - x.updatedAt).filter((s) => s.projectId === "p1");
  const lists = [{ sessions: all, project: "p1", open: teamOrder(latest.filter((s) => !s.archived)).map((s) => s.id), archived: latest.filter((s) => s.archived).map((s) => s.id) }];
  await expect(lines(lists)).toMatchFileSnapshot(fixture("lists.json"));
});

it("records pictures named in messages", async () => {
  const names = ["a.png", "a.png-2", "bild-1.jpg"];
  const cases: [text: string, at: number][] = [
    ["", 0],
    ["make @a.png look like @bild-1.jpg", 4],
    ["@a.png", 6],
    ["@a.png-2 (@a.png)", 10],
    ["me@a.png and @a.pngs", 8],
    ["look at @a.png, then @a.png.", 7],
    ["a @a.png b", 2],
    ["line\n@a.png\nnext", 5],
    ["no names, only words", 9],
    ["schön @bild-1.jpg・次", 7],
  ];
  const rows = cases.map(([text, at]) => ({
    text,
    names,
    parts: mentionParts(text, names).map((p) => [p.text, !!p.name]),
    without: removeMention(text, names[0]!),
    // Where it is in UTF-8, as Rust counts.
    at: Buffer.byteLength(text.slice(0, at)),
    written: insertMentions(text, at, at, names).text,
  }));
  await expect(lines(rows)).toMatchFileSnapshot(fixture("mentions.json"));
});

it("records the terminal panel's rules", async () => {
  const clean = [
    "plain\nlines\n",
    "\x1b[1;32mgreen\x1b[0m and \x1b[?25lhidden",
    "10%\r50%\r100%\ndone",
    "10%\r50%\r",
    "windows\r\nends\r\r\nhere",
    "\x1b]0;a title\x07after \x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\",
    "\x1b]0;never ends",
    "\x1b[31",
    "\x1b[>4;mvim\x1b[<u asks",
    "\x1b(B \x1bM \x1b7 \x1b=",
    "half \x1b",
    "schön \x1b[4m日本\x1b[24m 🙂",
  ];
  const trim = [
    { text: "one\ntwo\nthree", max: 9 },
    { text: "one\ntwo\nthree", max: 100 },
    { text: "a line without an end", max: 5 },
    { text: "x\n" + "y".repeat(10), max: 10 },
  ];
  const cwd = [
    { cwd: "/home/sam/shop", root: "/home/sam/shop" },
    { cwd: "/home/sam/shop/src/cart", root: "/home/sam/shop/" },
    { cwd: "/tmp", root: "/home/sam/shop" },
    { cwd: "/home/sam/shopping", root: "/home/sam/shop" },
    { cwd: "/anything", root: "/" },
  ];
  const history = [["ls", "ls", " ls ", "", "  ", "git status", "ls"], Array.from({ length: 205 }, (_, i) => `echo ${i}`)];
  const names = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", "Backspace", "Tab", "Escape", "Delete", "PageUp", "PageDown", "Insert"];
  const plain = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };
  const keys = [
    ...[...names, ...Array.from({ length: 13 }, (_, i) => `F${i + 1}`), "a", "ü", "Shift", " "].map((key) => ({ ...plain, key })),
    ...["a", "z", "[", "\\", "@", " ", "1", "`", "ü"].map((key) => ({ ...plain, key, ctrlKey: true })),
    ...["a", "ArrowLeft", "Enter"].map((key) => ({ ...plain, key, altKey: true })),
    { ...plain, key: "c", ctrlKey: true, altKey: true },
    { ...plain, key: "Tab", shiftKey: true },
    { ...plain, key: "c", metaKey: true },
  ];
  const rows = [
    ...clean.map((t) => ({ what: "clean", in: t, out: cleanTerminalText(t) })),
    ...[
      ["$ echo hel \rlo\nhello", 10],
      ["$ 日本日本 \r日 e\u0301🙂abcdef \rg", 10],
      ["10% \r50% \r100%", 10],
      ["exactly 10\rover it", 10],
    ].map(([text, cols]) => ({ what: "clean-in", in: { text, cols }, out: cleanTerminalText(text as string, cols as number) })),
    ...trim.map((t) => ({ what: "trim", in: t, out: trimOutput(t.text, t.max) })),
    ...cwd.map((t) => ({ what: "cwd", in: t, out: shortCwd(t.cwd, t.root) })),
    ...history.map((t) => ({ what: "history", in: t, out: t.reduce<string[]>((l, line) => pushHistory(l, line), []) })),
    ...keys.map((t) => ({ what: "key", in: t, out: terminalKeyBytes(t) })),
  ];
  await expect(lines(rows)).toMatchFileSnapshot(fixture("terminal.json"));
});

it("records diffs", async () => {
  const pairs: [string, string][] = [
    ["", ""],
    ["", "x\ny"],
    ["x\ny\n", ""],
    ["a\nb\nc\nd", "a\nB\nc\nd\ne"],
    ["same\n", "same\n"],
    ["no newline", "no newline\n"],
    [Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"), Array.from({ length: 40 }, (_, i) => (i === 5 || i === 30 ? `changed ${i}` : `line ${i}`)).join("\n")],
    ["a\r\nb\r\n", "a\r\nc\r\n"],
  ];
  const edits = pairs.map(([before, after]) => {
    const all = diffLines(before, after);
    return { before, after, ...diffStats(all), hunks: hunks(all).map((h) => ({ oldStart: h.oldStart, newStart: h.newStart, lines: h.lines.length })) };
  });
  await expect(lines(edits)).toMatchFileSnapshot(fixture("edits.json"));

  const git = [
    "",
    "diff --git a/x.ts b/x.ts\nindex 1..2 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -1,3 +1,4 @@ function f() {\n a\n-b\n+B\n+c\n d\n@@ -20 +21 @@\n-z\n+Z\n\\ No newline at end of file\ndiff --git a/new file.txt b/new file.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new file.txt\t\n@@ -0,0 +1 @@\n+hello\n",
    // Content that looks like headers, a path git quotes, a binary (no line of its own names it) and a rename.
    "diff --git a/q.sql b/q.sql\n--- a/q.sql\n+++ b/q.sql\n@@ -1,3 +1,2 @@\n a\n--- a comment\n-x\n+++ b\ndiff --git \"a/caf\\303\\251 \\\"x\\\".txt\" \"b/caf\\303\\251 \\\"x\\\".txt\"\n--- \"a/caf\\303\\251 \\\"x\\\".txt\"\n+++ \"b/caf\\303\\251 \\\"x\\\".txt\"\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/my b/pic.png b/my b/pic.png\nnew file mode 100644\nBinary files /dev/null and b/my b/pic.png differ\ndiff --git a/old name.rs b/new.rs\nsimilarity index 100%\nrename from old name.rs\nrename to new.rs\n",
  ];
  const parsed = git.map((text) => ({ text, files: splitUnifiedDiff(text).map(({ path, added, removed }) => ({ path, added, removed })), numbers: newLineNumbers(text).map((n) => n ?? null) }));
  await expect(lines(parsed)).toMatchFileSnapshot(fixture("git-diffs.json"));
});

it("records session tabs, search and shown paths", async () => {
  const start: SessionTabs = { status: "ready", tabs: [], active: null, closed: [] };
  const open = (...ids: string[]): TabsEvent[] => ids.map((id) => ({ type: "open", id }));
  const runs: TabsEvent[][] = [
    [...open("a", "b", "c", "b"), { type: "close", id: "b" }, { type: "close", id: "c" }, { type: "reopen" }, { type: "reopen" }, { type: "reopen" }],
    [...open("a", "b", "c", "a", "d"), { type: "next" }, { type: "next" }, { type: "next" }, { type: "previous" }, { type: "closeOthers", id: "d" }, { type: "closeOthers", id: "x" }, { type: "next" }],
    [...open("a", "b", "c"), { type: "move", id: "a", index: 1 }, { type: "move", id: "c", index: 0 }, { type: "move", id: "c", index: 9 }, { type: "move", id: "x", index: 0 }],
    [...open("a", "b", "c", "d"), { type: "close", id: "a" }, { type: "close", id: "x" }, { type: "sessions", ids: new Set(["b", "c"]) }, { type: "reopen" }],
    [...open("a"), { type: "close", id: "a" }, { type: "next" }, { type: "previous" }],
    open(...Array.from({ length: 33 }, (_, i) => `t${i}`)),
  ];
  const tabs = runs.map((events) => {
    let s = start;
    const steps = events.map((ev) => {
      s = transition(s, ev);
      return { event: ev.type === "sessions" ? { ...ev, ids: [...ev.ids] } : ev, tabs: s.tabs, active: s.active, closed: s.closed.map((c) => [c.id, c.index]) };
    });
    return { what: "tabs", steps };
  });

  const said = (id: string, over: Partial<CodeSession>) => session({ id, ...over });
  const user = (text: string, more = {}): AgentItem => ({ kind: "user", id: `u-${text.length}`, text, at: 1, ...more });
  const wrote = (file: string): AgentItem => ({ kind: "tool", id: `t-${file}`, callId: `c-${file}`, name: "write_file", args: { path: file }, status: "done", output: "", edit: { path: file, before: "", after: "x" } });
  const sessions = [
    said("one", { title: "Fix the cart total", updatedAt: 5, items: [user("The discount comes  off\n after tax"), wrote("src/cart.ts")] }),
    said("two", { title: "Notes", updatedAt: 9, items: [user(`${"word ".repeat(30)}the CART is here ${"more ".repeat(60)}`), user("cart from a note", { auto: "note" })] }),
    said("three", { title: "Cart page", updatedAt: 2 }),
    said("four", { title: "Über Größe", updatedAt: 1, items: [user("/go", { command: "/review cart" })] }),
  ];
  const search = ["cart", "CART total", "discount tax", "cart.ts", "größe", "nothing like it", "  "].map((query) => ({
    what: "search",
    query,
    hits: searchSessions(sessions, query).map((h) => ({ id: h.session.id, field: h.field, snippet: h.snippet })),
  }));
  const paths = ["/Users/sam", "/Users/sam/shop", "/home/sam/a b", "/Users/", "/Users//x", "/homes/sam", "C:\\Users\\Sam\\shop", "D:\\work", "/srv/home/sam", ""];
  const rows = [...tabs, { what: "sessions", sessions: plain(sessions) }, ...search, ...paths.map((p) => ({ what: "path", in: p, out: displayPath(p) }))];
  await expect(lines(rows)).toMatchFileSnapshot(fixture("sidebar.json"));
});
