import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";
import { insertMentions, mentionParts, removeMention } from "@/lib/chat/image-mentions";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { sessionActivity } from "./activity";
import { DEFAULT_CODE_SETTINGS } from "./code-settings";
import { codeCommentBlock } from "./code-comment";
import { diffLines, diffStats, hunks, newLineNumbers, splitUnifiedDiff, unifiedKinds } from "./diff";
import { matchCommands, slashCommands, type CustomList } from "./commands";
import { displayPath, filesByTurn, folderEntries } from "./files";
import { limitState, type UsageLimits } from "./limits";
import { contextParts, sessionStats } from "./stats";
import { subagentNodes, workingCount } from "./subagent-view";
import { completeMention, mentionAt, mentionOptions } from "./mentions";
import { createHost, type HostEnv } from "./host";
import type { AgentItem, Todo, ToolStatus } from "./loop";
import { applyEvent, COMMAND_TYPES, emptyView, type CodeSession, type HostCommand, type HostEvent, type HostView, type RunContext, type RunView } from "./protocol";
import { createClient, type Transport } from "./sdk";
import { searchSessions } from "./session-search";
import { transition, type SessionTabs, type TabsEvent } from "./session-tabs";
import { cleanTerminalText, pushHistory, shortCwd, terminalKeyBytes, trimOutput } from "./terminal";
import { teamOrder } from "./team";
import { isComputerTool } from "@/lib/desktop/computer";
import { commandRule, describeCall } from "./tools";
import { lookupsState, lookupsSummary, transcriptEntries } from "./transcript";
import { cellNumber, isNumericColumn, quoteBareCallouts, sortRows, tableCsv, tableTsv } from "@/lib/visuals/visuals";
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
    { type: "run.changed", seq: 8, id: "s1", run: { pending: { toolId: "t", ask: "q1" }, queue: [{ kind: "user", id: "q", text: "later", at: 1, queued: true }] } },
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
    "session.answer": { type: "session.answer", id, ask: "q1", approval: "always", whole: true },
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

it("records the line of every tool call, and of a run of them", async () => {
  const patch = "*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** Add File: b.ts\n+z\n*** End Patch";
  const calls: [string, Record<string, unknown>][] = [
    ["read_file", { path: "src/a.ts" }], ["read_file", {}], ["read_files", { files: [{ path: "a" }, { path: "b" }] }], ["read_files", { files: [{ path: "a" }] }], ["read_files", {}],
    ["outline", { path: "a.ts" }], ["generate_image", { prompt: " a  red\nfox " }], ["generate_image", {}], ["generate_video", { prompt: "x".repeat(80) }],
    ["show_artifact", { title: "Report", path: "r.html" }], ["show_artifact", { path: "r.html" }], ["list_dir", {}], ["list_dir", { path: "src" }], ["glob", { pattern: "**/*.ts" }], ["grep", { pattern: "total(" }],
    ["git_status", {}], ["git_diff", {}], ["edit_file", { path: "a.ts" }], ["write_file", { path: "a.ts" }], ["run_command", { command: "npm test\necho done" }], ["update_todos", {}], ["propose_plan", {}],
    ["search_sessions", { query: "tax" }], ["task", { description: "look" }], ["task", {}], ["task", { edit: true }], ["task", { edit: true, description: "fix" }], ["multi_edit", { path: "a.ts" }], ["team_board", {}],
    ["message_session", { to: "s2" }], ["wait_for_sessions", {}], ["start_helper", {}], ["start_helper", { description: "tests" }], ["merge_helper", { session: "s2" }], ["rename_session", { title: "T" }],
    ["list_worktrees", {}], ["create_worktree", { move: true }], ["create_worktree", {}], ["move_to_worktree", { worktree: "w" }], ["remove_worktree", { worktree: "w" }], ["run_script", { script: "x" }],
    ["apply_patch", { patch }], ["apply_patch", { patch: "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@" }], ["apply_patch", { patch: "--- /dev/null\n+++ b/n.ts\t2026" }], ["apply_patch", {}],
    ["move_file", { from: "a", to: "b" }], ["delete_file", { path: "a" }], ["git_log", {}], ["git_blame", { path: "a", start: 3 }], ["git_blame", { path: "a" }],
    ["reference", { name: "lib", path: "src", pattern: "x" }], ["reference", { name: "lib" }], ["skill", { name: "pdf" }], ["skill", { name: "pdf", file: "a.md" }],
    ["git_branch", { name: "b", create: true }], ["git_branch", { name: "b" }], ["git_branch", {}], ["git_commit", { message: "Fix\n\nmore" }], ["start_background", { command: "npm run dev" }],
    ["read_background", { id: "b1" }], ["stop_background", { id: "b1" }], ["read_terminal", {}], ["request_secret", { name: "KEY" }], ["ask_user", { question: "Which?" }], ["ask_user", {}],
    ["browser_open", { url: "http://localhost" }], ["browser_tabs", { action: "show" }], ["browser_tabs", { action: "close" }], ["browser_tabs", {}], ["browser_read", {}], ["browser_screenshot", {}], ["browser_snapshot", {}], ["browser_eval", { script: "document.title" }], ["browser_console", {}],
    ["browser_network", { id: 4 }], ["browser_network", {}], ["browser_performance", {}], ["browser_heap", {}], ["browser_audit", {}], ["browser_click", { text: "Save" }], ["browser_click", { ref: 7 }], ["browser_click", { selector: "#a" }],
    ["browser_type", { ref: "e1" }], ["browser_type", { selector: "#a" }], ["web_search", { query: "rust" }], ["fetch_url", { url: "https://a.b/c" }], ["mcp__notes__find", {}], ["mcp__notes", {}],
    ["delete_file", { path: "a\u202egnp.sj\u001b[2K\u009b8m\u200b\tb" }], ["run_command", { command: "a\r\nb\rc" }],
    ["run_terminal", { command: "ls" }], ["read_computer_file", { path: "/a" }], ["list_computer_dir", { path: "/" }], ["write_computer_file", { path: "/a" }], ["open_url", { url: "u" }], ["read_clipboard", {}], ["write_clipboard", {}], ["take_screenshot", {}], ["notify", { title: "Hi" }],
    ["app_list", {}], ["app_open", { app: "Notes" }], ["app_open", {}], ["app_screenshot", { app: "Notes" }], ["app_click", { app: "Notes", clicks: 2 }], ["app_scroll", { direction: "down", app: "Notes" }], ["app_type", { text: "a\n b", app: "Notes" }], ["app_key", { keys: "cmd+s", app: "Notes" }],
    ["screen_screenshot", {}], ["screen_click", { x: 3, y: 4, button: "right" }], ["screen_click", { clicks: 3 }], ["screen_scroll", { direction: "up", x: 1, y: 2 }], ["screen_type", { text: "y".repeat(70) }], ["screen_key", { keys: "esc" }],
    ["user_browser_tabs", { action: "open", url: "https://a.b/c?d" }], ["user_browser_tabs", { action: "close" }], ["user_browser_tabs", { action: "focus" }], ["user_browser_tabs", {}], ["user_browser_navigate", { url: "https://a.b/c" }], ["user_browser_navigate", {}],
    ["user_browser_snapshot", {}], ["user_browser_find", { query: "q" }], ["user_browser_read", {}], ["user_browser_screenshot", {}], ["user_browser_click", { ref: "e2" }], ["user_browser_click", { x: 1, y: 2 }], ["user_browser_type", { ref: "e2" }], ["user_browser_select", { value: "v" }],
    ["user_browser_press", { keys: "Enter" }], ["user_browser_scroll", {}], ["user_browser_hover", { ref: "e2" }], ["user_browser_wait", { text: "ok" }], ["user_browser_wait", {}], ["user_browser_eval", {}], ["user_browser_console", {}], ["user_browser_network", {}], ["new_tool", {}],
  ];
  const runs = [
    ...calls.map((c) => [c]),
    ...["npm test -- -u", " ls  -la", "ls", "cargo\tbuild --release", "a && b", "echo $HOME", "cat x > y", "a\nb", "(x)", ""].map((command) => [["run_command", { command }]]),
    calls,
    calls.slice(0, 20),
    [["grep", {}], ["glob", {}]], [["grep", {}], ["git_log", {}], ["skill", {}]], [["update_todos", {}], ["update_todos", {}], ["update_todos", {}]], [["read_output", {}], ["read_terminal", {}]], [["mcp__a__b", {}], ["new_tool", {}]],
  ] as [string, Record<string, unknown>][][];
  const cases = runs.map((run) => {
    const all = run.map(([name, args], i) => tool(`t${i}`, name, "done", args) as Extract<AgentItem, { kind: "tool" }>);
    return { calls: all, each: all.map((t) => describeCall(t.name, t.args)), dialogs: all.map((t) => isComputerTool(t.name)), summary: lookupsSummary(all), rule: typeof run[0][1].command === "string" ? commandRule(run[0][1].command) : null };
  });
  await expect(lines(cases)).toMatchFileSnapshot(fixture("calls.json"));
});

it("records tables: which columns are numbers, their order, and as text", async () => {
  const cells = ["", "-", "—", "Cart", "109.00", "1,234", "$5.2", "$ 5", "-3%", "−4", "12 ms", "~10", "<= 3", ">2", "1.2k", "3M", "2B", "100 – 10", "1.", ".5", "1.2.3", "v2", "7 people", "5 apples", "€9", "+3", "12°C", "1 2"];
  const rows = [["item 10", "3", "a,b"], ["item 2", "12%", 'say "x"'], ["Item 1", "-", "one\n\ttwo"], ["", "$1.5", ""], ["zeta", "3", " x "], ["ABC", "", "q"]];
  const data = { head: ["Name", "Cost", "Note"], rows };
  // The rows' places after sorting: each row carries its own.
  const order = (col: number, dir: "asc" | "desc") => sortRows(rows.map((r, i) => [...r, String(i)]), col, dir).map((r) => Number(r[3]));
  const recorded = {
    cells: cells.map((c) => [c, cellNumber(c)]),
    rows,
    numeric: [0, 1, 2].map((c) => isNumericColumn(rows, c)),
    orders: [0, 1, 2].flatMap((c) => (["asc", "desc"] as const).map((dir) => ({ column: c, up: dir === "asc", order: order(c, dir) }))),
    csv: tableCsv(data),
    tsv: tableTsv(data),
    head: data.head,
  };
  await expect(`${JSON.stringify(recorded, null, 1)}\n`).toMatchFileSnapshot(fixture("tables.json"));
});

it("records how code is coloured", async () => {
  const samples: [string, string][] = [
    ["ts", 'const net = sum - discount;\nreturn net + tax(net);'],
    ["ts", '// why\nimport { a } from "./a";\nexport async function load() {\n  const x = await a.get("k", 12);\n  return x ?? null;\n}'],
    ["json", '{\n  "name": "shop",\n  "port": 3000,\n  "open": true\n}'],
    ["python", '# hi\ndef total(items):\n    return sum(items) * 1.2'],
    ["bash", 'cd web && npm install # once\necho "done"'],
    ["rust", 'fn main() {\n    let n = 3;\n    // look\n    println!("{}", n);\n}'],
    ["sql", "SELECT name FROM users WHERE id = 7 -- one"],
    ["diff", "@@ -1 +1 @@\n-old\n+new\n same"],
    ["html", '<a href="x">go</a><!-- end -->'],
    ["go", 'func add(a int) int {\n\treturn a + 1 // more\n}'],
    ["yaml", "# CI\nname: Build it\non:\n  push:\n    branches: [main, dev]\njobs:\n  - uses: actions/checkout@v6\n    with: { depth: 2 }\n    fast: true\n  - run: |\n      npm ci\n      npm test\n    timeout: 15\n"],
    ["toml", '# ours\n[package]\nname = "ngtr"\nedition = 2024\nfast = true\nmembers = [\n  "a", # one\n  "b",\n]\n[dependencies]\nserde = { version = "1", features = ["derive"] }\n'],
    ["css", '/* a */\n.card > a {\n  color: #ff0000;\n  margin: 0 12px;\n  width: calc(100% - 2px);\n  background: var(--soft);\n}\n'],
    ["tsx", 'const a = <div className="x">\n</div>;\nconst n = list.length + MOST_LINES;'],
    ["bash", 'cp "$from/a" "${to}/b" $1\necho "done"'],
    ["python", 'path = rf"a{b}"\n\nclass A:\n    def go(self):\n        return self.path'],
    ["c", '#include <stdio.h>\nint sum(int a) {\n  return add(a, 2);\n}'],
    ["c", 'static const int most = 3;\nstatic int go(const char *a) { return 0; }'],
    ["tsx", 'const f = <T,>(a: T) => a;\nfunction A() {\n  return (\n    <div key={n} className="x">\n      <B size={15} title={t("open")} />\n      {list.length > 0 && <i>{name}</i>} words\n    </div>\n  );\n}\nconst more = "x";'],
    ["html", '<!doctype html>\n<style>b { color: red }</style>\n<p id=a class="b c">x</p>\n<script type="module">\nlet a = 1; // x\n</script>'],
    ["java", 'public class Shop extends Base {\n  private final int count = 3;\n  @Override\n  public String name(List<String> items) {\n    var all = new ArrayList<String>();\n    return "x" + items.size();\n  }\n}'],
    ["rust", "struct Part<'a> {\n    name: &'a str,\n    kind: Kind,\n}\nfn go(kind: Kind) -> Option<Kind> {\n    let c = '\\n';\n    Some(Kind::Text)\n}"],
    ["go", 'func (s *Server) Run(n int) error {\n\treturn nil\n}'],
    ["ts", 'const word = /^[a-z/]+\\/b"c$/gi;\nif (/x y/.test(name)) list.split(/, */);\nconst part = total / count / 2;\nfunction f() {\n  return /end/;\n}'],
  ];
  const { createLowlight, common } = await import("lowlight");
  const low = createLowlight(common);
  type Node = { type: string; value?: string; children?: Node[]; properties?: { className?: string[] } };
  const parts = (n: Node, look: string): [string, string][] => (n.type === "text" ? [[look, n.value ?? ""]] : (n.children ?? []).flatMap((c) => parts(c, c.properties?.className?.join(" ") ?? look)));
  await expect(lines(samples.map(([language, code]) => ({ language, code, parts: parts(low.highlight(language, code) as Node, "") })))).toMatchFileSnapshot(fixture("code.json"));
});

it("records the menu of slash commands, and what it offers for what is typed", async () => {
  const custom: CustomList = {
    skills: [
      { name: "test", description: "Our own way to test", source: "project" },
      { name: "changelog", description: "Write the changelog", source: "user" },
      { name: "notes:find", description: "Find a note", source: "mcp" },
    ],
    commands: [
      { name: "ship", description: "Deploy to staging", source: "project" },
      { name: "tools:lint", description: "Lint it all", source: "plugin" },
    ],
  };
  const commands = slashCommands(custom);
  const drafts = ["/", "/te", "/TEST", "/find", "/tools:", "/changelog ", "test", "/zzz", "/a/b", "/-", "/é", ""];
  await expect(`${JSON.stringify({ commands, offered: drafts.map((draft) => ({ draft, names: matchCommands(draft, commands).map((c) => c.name) })) }, null, 1)}\n`).toMatchFileSnapshot(fixture("slash.json"));
});

it("records what an `@` offers, and the word it completes", async () => {
  const files = ["src/cart.ts", "src/cart.test.ts", "src/lib/money.ts", "src/lib/my notes.md", "package.json", "README.md", "docs/übersicht.md", "a/b/c/cart/index.ts"];
  const references = [
    { name: "docs", source: "../docs" },
    { name: "Cart-api", source: "github" },
  ];
  const typed: [string, string][] = [["@", ""], ["look at @ca", "rt.ts now"], ["(@src/li", " x"], ["me@a.b", ""], ["@a b", ""], ["@my\\ no", "tes\\ x y"], ["@a.ts#2", ""], ["@x @y", ""], ["schön・ @ü", "ber"], ["one\n@tw", "\nthree"], ["none", ""], ["@a(@b", ""]];
  const words = typed.map(([before, after]) => {
    const at = mentionAt(before + after, before.length);
    const completed = !at
      ? []
      : ["src/cart.ts", "src/lib/", "src/lib/my notes.md"].map((name) => {
          const done = completeMention(before + after, before.length, at.start, name);
          return { name, text: done.text, until: done.text.slice(0, done.cursor) };
        });
    return { before, after, at: { until: at && before.slice(0, at.start), query: at && at.query }, completed };
  });
  const offered = ["", "cart", "CART", "src/", "lib", "mts", "my n", "d", "ü", "zzz"].map((query) => ({ query, rows: mentionOptions(query, files, references) }));
  await expect(`${JSON.stringify({ files, references, words, offered }, null, 1)}\n`).toMatchFileSnapshot(fixture("paths.json"));
});

it("records the tree of a session's subagents", async () => {
  const usage = (id: string, input: number) => ({ ...said(id, "x"), usage: { input, output: 5 } }) as AgentItem;
  const task = (id: string, status: Parameters<typeof tool>[2], args: Parameters<typeof tool>[3], over: object = {}) => tool(id, "task", status, args, { subagent: { id: `s-${id}`, agent: "explore" }, ...over });
  const inside = [usage("i1", 100), tool("i2", "read_file", "done", { path: "a.ts" }), task("i3", "running", { description: "Deeper" }, { sub: [usage("i4", 7), tool("i5", "grep", "running", { pattern: "tax" })] }), tool("i6", "read_file", "running", { path: "b.ts" })];
  const behind = (status: string) => ({ background: { status }, sub: [usage("b1", 10)] });
  const items: AgentItem[] = [
    typed("u1", "first"),
    task("t1", "done", { description: "Ended before this message" }),
    task("t2", "done", { description: "Still going\n  in the   background" }, behind("running")),
    typed("u2", "second"),
    { ...typed("n", "a note"), auto: "hook" } as AgentItem,
    task("t3", "running", { description: "", prompt: `${"é".repeat(119)}👍 more` }, { sub: inside }),
    task("t4", "running", { description: "Thinking" }),
    ...(["waiting", "error", "denied", "stopped"] as const).map((s, i) => task(`e${i}`, s, {})),
    task("t5", "done", { description: "Was in the background" }, behind("done")),
    tool("t6", "task", "running", { description: "No agent yet" }),
  ];
  const cases = [[], items.slice(1, 3), items];
  const rows = cases.map((items) => ({ items, nodes: subagentNodes(items), working: workingCount(subagentNodes(items)) }));
  await expect(lines(rows)).toMatchFileSnapshot(fixture("subagents.json"));
});

it("records what a session did and what fills its model's window", async () => {
  const edit = (path: string) => ({ edit: { path, before: "x", after: "y" } });
  const step = (id: string, text: string, input: number, over: object = {}) => ({ ...said(id, text), usage: { input, output: 20, cached: 10 }, ...over }) as AgentItem;
  const call = [{ id: "c", name: "read_file", arguments: "{}" }];
  const work: AgentItem[] = [
    typed("u1", "Größe prüfen 👍"),
    step("a1", "Looking.", 3000, { reasoning: "old thoughts", calls: call }),
    tool("t1", "read_file", "done", { path: "a.ts", n: 1, deep: { x: [true, null, "é\n"] } }, { output: "1\tconst a = 1;" }),
    tool("t2", "run_command", "done", { command: "npm test" }, { output: "failed", exitCode: 1 }),
    tool("t3", "run_command", "denied", { command: "rm -rf x" }),
    tool("t4", "run_command", "error", { command: "nope" }),
    tool("t5", "edit_file", "done", { path: "a.ts" }, edit("a.ts")),
    tool("t6", "task", "done", { prompt: "look" }, { output: "found", sub: [step("s1", "x", 500), tool("s2", "task", "done", {}, { sub: [step("s3", "y", 100)] })] }),
    tool("t7", "web_search", "done", { query: "tax" }, { output: "results" }),
    tool("t8", "computer_screenshot", "done", {}, { image: "data:image/png;base64,AA" }),
    { kind: "error", id: "e1", text: "The provider is down." } as AgentItem,
  ];
  const picture = { id: "p", name: "a.png", size: 1, truncated: false, kind: "image", text: "", dataUrl: "data:image/png;base64,AA" };
  const doc = { id: "d", name: "a.txt", size: 10, truncated: false, kind: "text", text: "some words" };
  const more: AgentItem[] = [
    { ...typed("n", "a note"), auto: "hook" } as AgentItem,
    { ...typed("u2", "and this"), attachments: [picture, doc] } as AgentItem,
    step("a2", "Done.", 0, { reasoning: "new thoughts", calls: call }),
  ];
  const summary = { kind: "compaction", id: "k", at: 5, status: "done", steps: 11, text: " What was done. " } as unknown as AgentItem;
  const long = typed("l", `${"a".repeat(1000)}ü${"b".repeat(1200)}`);
  const cases: AgentItem[][] = [[], work, [...work, ...more], [...work, summary, ...more], [long, long, long, long, long, summary, ...more], [summary, step("a", "x", 9000)], [{ ...summary, status: "running" } as AgentItem, typed("u", "hi")]];
  const rows = cases.map((items) => ({ items, stats: sessionStats(items), parts: contextParts(items) }));
  await expect(lines(rows)).toMatchFileSnapshot(fixture("stats.json"));
});

it("records what is said when a session comes near a cap", async () => {
  const step = (id: string, input: number, output: number, cost?: number) => ({ ...said(id, ""), usage: { input, output }, ...(cost === undefined ? {} : { cost }) }) as AgentItem;
  const sub = tool("t", "task", "done", { prompt: "look" }, { output: "found", sub: [typed("s", "look"), step("b", 500, 100, 0.125)] });
  const items = [typed("u1", "one"), step("a", 6000, 0), typed("u2", "two"), { ...typed("h", "a hook"), auto: "hook" } as AgentItem, step("c", 700, 100, 4.1), sub];
  const none = { turnTokens: 0, sessionTokens: 0, sessionCost: 0 };
  const caps: UsageLimits[] = [none, { ...none, turnTokens: 1750 }, { ...none, turnTokens: 1751 }, { ...none, turnTokens: 1400 }, { ...none, sessionTokens: 9000 }, { ...none, sessionTokens: 9250 }, { ...none, sessionTokens: 9251 }, { ...none, sessionCost: 5 }, { ...none, sessionCost: 4.225 }, { turnTokens: 1500, sessionTokens: 9000, sessionCost: 5 }, { turnTokens: 2000, sessionTokens: 7400, sessionCost: 5 }];
  const big = [typed("u", "go"), step("a", 1_250_000, 0, 12.5), step("b", 120_499, 1, 0.005)];
  const bigCaps: UsageLimits[] = [{ ...none, turnTokens: 1_500_000 }, { ...none, sessionTokens: 1_650_000 }, { ...none, sessionCost: 14.5 }];
  const small = [step("a", 120_500, 0, 1.005)];
  const smallCaps: UsageLimits[] = [{ ...none, turnTokens: 150_000 }, { ...none, sessionCost: 1.25 }];
  const rows = ([[items, caps], [big, bigCaps], [small, smallCaps]] as const).flatMap(([items, all]) => all.map((limits) => ({ items, limits, near: limitState(items, limits).near })));
  await expect(lines(rows)).toMatchFileSnapshot(fixture("limits.json"));
});

it("records the files each turn changed", async () => {
  const edit = (path: string, before: string, after: string) => ({ edit: { path, before, after } });
  const cases: AgentItem[][] = [
    [],
    [typed("u", "hi"), said("a", "Hello.")],
    [typed("u", "fix"), tool("e1", "edit_file", "done", { path: "a.ts" }, edit("a.ts", "x", "y")), tool("w1", "write_file", "done", { path: "b.ts" }, edit("b.ts", "", "z")), tool("e2", "edit_file", "done", {}, edit("b.ts", "z", "zz")), said("a", "Done.")],
    [typed("u1", "one"), tool("w1", "write_file", "done", { path: "a" }, edit("", "", "z")), typed("u2", "two"), tool("e1", "edit_file", "error", { path: "b" }, edit("b", "x", "y")), typed("u3", "three"), tool("w2", "write_file", "done", {}, edit("c", "", ""))],
    [typed("u1", "one"), tool("e1", "edit_file", "done", {}, edit("a", "", "y")), { ...typed("s", "also"), steer: true } as AgentItem, { ...typed("n", "note"), auto: "hook" } as AgentItem, tool("p", "apply_patch", "done", {}, { edit: { path: "b", before: "", after: "1" }, edits: [{ path: "b", before: "", after: "1" }, { path: "c", before: "1", after: "" }] })],
  ];
  const turns = cases.map((items) => ({ items, turns: [...filesByTurn(items)].map(([end, files]) => ({ end, files })) }));
  await expect(lines(turns)).toMatchFileSnapshot(fixture("turn-files.json"));
  const listed = [[], ["a.txt"], ["index.html", "src", "src/a.js", "src/lib", "src/lib/b.js", "empty", "docs/x/y.md"]];
  await expect(lines(listed.map((paths) => ({ paths, folders: [...folderEntries(paths)].sort() })))).toMatchFileSnapshot(fixture("folders.json"));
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
  const parsed = git.map((text) => ({ text, files: splitUnifiedDiff(text).map(({ path, text, added, removed }) => ({ path, added, removed, kinds: unifiedKinds(text.split("\n")) })), numbers: newLineNumbers(text).map((n) => n ?? null) }));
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

it("records comments on code", async () => {
  // A line of a diff, its number in the file as it is now, and which lines are selected.
  const code = ["const a = 1;", "", "  b();  ", "gone();", "```md", "x".repeat(1600), ""];
  const numbers = [12, 13, 14, undefined, 15, 16, 17];
  const picks = [[0, 0], [0, 2], [1, 3], [3, 3], [2, 4], [4, 5], [1, 1], [6, 6]];
  const rows = picks.map(([from, to]) => {
    const spot = { path: "src/a b.ts", lines: numbers.slice(from, to + 1).map((n) => n ?? 0) };
    return { from, to, block: codeCommentBlock(spot, code.slice(from, to + 1).join("\n")) };
  });
  await expect(lines([{ path: "src/a b.ts", code, numbers: numbers.map((n) => n ?? null) }, ...rows])).toMatchFileSnapshot(fixture("comments.json"));
});

it("records callouts written without their >", async () => {
  const texts = [
    "[!NOTE] Mind the gap.\nAnd the step.\n\nThen go on.",
    "First.\n[!warning]\nIt is hot.",
    "[!TIP]\n[!NOTE]\nOnly the last counts.",
    "[!TIP] One\n> already quoted",
    "```md\n[!NOTE] left alone\n```\n[!CAUTION] not this one",
    "> [!NOTE]\n> as it should be",
    "[!OTHER] is no kind, and a [!NOTE] inside a line is none.",
  ];
  await expect(lines(texts.map((text) => ({ text, quoted: quoteBareCallouts(text) })))).toMatchFileSnapshot(fixture("callouts.json"));
});
