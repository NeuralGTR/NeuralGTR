import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { applyEvent, emptyView, type CodeSession, type HostCommand, type HostEvent, type RunView } from "@/lib/agent/protocol";
import { YES_AFTER_MS } from "@/lib/agent/question";

import { runTui, type TuiOptions } from "./tui-app";

/** The full-screen interface with a keyboard and a screen of its own, and a host that only notes what it is sent. */
const home = mkdtempSync(path.join(tmpdir(), "ngtr-tui-"));
const real = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr.write };
let shown = "";
let keys: PassThrough;
/** Ends the turn and quits, which stops the clock on the screen. */
let leave: () => Promise<void>;
beforeEach(() => {
  shown = "";
  keys = new PassThrough();
  const screen = Object.assign(new PassThrough(), { columns: 100, rows: 30 });
  // The last whole frame: what is there now.
  screen.on("data", (d) => String(d).includes("\x1b[H") && (shown = String(d)));
  Object.defineProperty(process, "stdin", { value: keys, configurable: true });
  Object.defineProperty(process, "stdout", { value: screen, configurable: true });
  process.stderr.write = (() => true) as typeof process.stderr.write;
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});
afterEach(async () => {
  await leave();
  Object.defineProperty(process, "stdin", { value: real.stdin, configurable: true });
  Object.defineProperty(process, "stdout", { value: real.stdout, configurable: true });
  process.stderr.write = real.stderr;
  vi.unstubAllEnvs();
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

/** As long as a question has to be there before a yes counts. */
const read = () => new Promise((r) => setTimeout(r, YES_AFTER_MS + 50));

function start() {
  const project = { id: "p1", name: "proj", root: home, network: true, addedAt: 0 };
  const session: CodeSession = { id: "s1", projectId: "p1", title: "Work", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask" } as CodeSession;
  let listen: (ev: HostEvent) => void = () => {};
  const sent: HostCommand[] = [];
  const host = { subscribe: (fn: typeof listen) => ((listen = fn), () => {}), handle: async (c: HostCommand) => void sent.push(c) };
  let seq = 1;
  const view = applyEvent(emptyView(), { type: "sessions.loaded", seq, sessions: [session] });
  const ended = runTui({
    host: host as unknown as TuiOptions["host"], view, session, project: "proj", mode: "ask", task: "", files: [], models: [], version: "0.0.0",
    ctx: { project, model: "m", contextTokens: 32_000, sandbox: false, platform: "linux" },
    call: async <T,>() => ({ skills: [], commands: [], plugins: [], files: [] }) as T,
    setPluginAsker: () => {}, setConfirmAsker: () => {}, setPickAsker: () => {}, onReload: () => {}, onPhonePaired: () => {},
    attention: { notify: false, sound: false } as TuiOptions["attention"], phone: async () => [], share: async () => [],
  });
  const waits = (pending: RunView["pending"]) => listen({ type: "run.changed", seq: ++seq, id: "s1", run: { pending, queue: [] } });
  leave = () => {
    listen({ type: "run.changed", seq: ++seq, id: "s1", run: null });
    // The first only clears what is typed.
    keys.write("\x03");
    keys.write("\x03");
    return ended;
  };
  return {
    waits,
    asks: (id: string, name: string, args: Record<string, unknown>, more: object = {}) => {
      listen({ type: "session.changed", seq: ++seq, id: "s1", change: {}, items: { from: 0, items: [{ kind: "tool", id, callId: id, name, args, status: "waiting", output: "", ...more }] } });
      waits({ toolId: id, ask: `ask-${id}` });
    },
    press: async (key: string) => {
      keys.write(key);
      await new Promise((r) => setTimeout(r, 10));
    },
    answers: () => sent.flatMap((c) => (c.type === "session.answer" ? [[c.ask, c.approval]] : [])),
  };
}

it.each([
  ["a command one rule covers", "run_command", { command: "npm test" }, {}, "for this command"],
  ["a chained command", "run_command", { command: "npm test && rm -rf /" }, {}, null],
  ["a command asked about every time", "run_command", { command: "npm test" }, { onceOnly: true }, null],
  ["an edit", "edit_file", { path: "a.ts", old_string: "a", new_string: "b" }, {}, "allow all edits"],
  ["a tool of an MCP server", "mcp__team__post", { text: "hi" }, {}, "for this tool"],
  ["deleting a file", "delete_file", { path: "a.ts" }, {}, null],
])("offers to remember only what is remembered: %s", async (_, name, args, more, offer) => {
  const t = start();
  t.asks("t1", name, args, more);
  await vi.waitFor(() => expect(shown).toContain("No"));
  expect(shown.includes("Yes, and")).toBe(offer !== null);
  if (offer) expect(shown).toContain(offer);
  await read();
  // Where it isn't offered its key answers nothing.
  await t.press("a");
  expect(t.answers()).toEqual(offer ? [["ask-t1", "always"]] : []);
});

it("lets go of a question that was answered elsewhere, and asks the next one", async () => {
  const t = start();
  t.asks("t1", "run_command", { command: "npm test" });
  await vi.waitFor(() => expect(shown).toContain("npm test"));
  t.waits(null);
  await t.press("y");
  expect(t.answers()).toEqual([]);
  t.asks("t2", "delete_file", { path: "a.ts" });
  await vi.waitFor(() => expect(shown).toContain("a.ts"));
  await read();
  await t.press("y");
  expect(t.answers()).toEqual([["ask-t2", "once"]]);
});

it("shows the command a script waits with, and takes no second press for it", async () => {
  const t = start();
  t.asks("t1", "delete_file", { path: "a.ts" });
  await vi.waitFor(() => expect(shown).toContain("a.ts"));
  await read();
  await t.press("\r");
  expect(t.answers()).toEqual([["ask-t1", "once"]]);
  t.waits(null);
  t.asks("t2", "run_script", { script: "await tools.run_command({ command: ['git push', '--force'].join(' ') })" }, {
    sub: [{ kind: "tool", id: "in", callId: "t2:1", name: "run_command", args: { command: "git push --force" }, status: "waiting", output: "", onceOnly: true }],
  });
  await vi.waitFor(() => expect(shown).toContain("git push --force"));
  expect(shown).not.toContain("Yes, and");
  await t.press("\r");
  await t.press("y");
  expect(t.answers()).toHaveLength(1);
  await read();
  await t.press("y");
  expect(t.answers()).toEqual([["ask-t1", "once"], ["ask-t2", "once"]]);
});

it("shows a page's script and what an MCP server's tool is given", async () => {
  const t = start();
  t.asks("t1", "browser_eval", { script: "document.title" });
  await vi.waitFor(() => expect(shown).toContain("document.title"));
  t.waits(null);
  t.asks("t2", "mcp__team__post", { text: "to everyone" });
  await vi.waitFor(() => expect(shown).toContain("to everyone"));
});
