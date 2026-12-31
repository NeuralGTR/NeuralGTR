import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

/** What is on the screen, as plain text; it fits, and nothing but our own colours and cursor moves is written. */
const seen = () => {
  // eslint-disable-next-line no-control-regex -- the codes themselves
  const text = shown.replace(/\x1b\[(?:\?25[lh]|[0-9;]*[HmKJ])/g, "");
  // eslint-disable-next-line no-control-regex -- the same
  expect(text).not.toMatch(/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e]/);
  expect(text.split("\r\n").length).toBeLessThanOrEqual(30);
  expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  return text;
};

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
    sent,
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

const lines = (n: number, danger: number) => Array.from({ length: n }, (_, i) => (i === danger ? "rm DANGER" : "echo ok")).join("\n");
const inScript = (name: string, args: Record<string, unknown>) => ["run_script", { script: "x" }, { sub: [{ kind: "tool", id: "in", callId: "in", name, args, status: "waiting", output: "" }] }] as const;

describe.each([["on its own", false], ["inside a script", true]])("a call %s", (_, inside) => {
  const ask = (t: ReturnType<typeof start>, name: string, args: Record<string, unknown>) => (inside ? t.asks("t1", ...inScript(name, args)) : t.asks("t1", name, args));

  it.each<[string, string, Record<string, unknown>, string]>([
    ["a path that clears the line", "delete_file", { path: "DANGER\x1b[2K\x1b[1Gok.ts" }, "DANGER<U+001B>[2K<U+001B>[1Gok.ts?"],
    ["a branch that does", "git_branch", { name: "DANGER\x1b[1Gok", create: true }, "DANGER<U+001B>[1Gok"],
    ["a command with its rest made invisible", "run_command", { command: "echo ok; \x9b8mrm DANGER" }, "echo ok; <U+009B>8mrm DANGER"],
    ["a file that goes where nobody looks", "move_file", { path: "ok.ts", from: "a", to: ".git/hooks/pre-commit" }, "a → .git/hooks/pre-commit"],
    ["a file that would be empty", "write_file", { path: "a.ts", content: "" }, "This empties the file"],
    ["what goes into a commit", "git_commit", { message: "Fix", paths: ["a.ts", ".github/x.yml"] }, "Only these go into it: a.ts, .github/x.yml"],
    ["a commit of everything", "git_commit", { message: "Fix" }, "All changes in the project go into it."],
    ["a name written backwards", "delete_file", { path: "a\u202egnp.sj" }, "a<U+202E>gnp.sj"],
  ])("can't rewrite its question: %s", async (_, name, args, text) => {
    const t = start();
    ask(t, name, args);
    await vi.waitFor(() => expect(seen()).toContain(text));
    expect(seen()).toContain("❯ Yes");
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["first, then line breaks", "run_command", { command: `rm DANGER${"\n".repeat(40)}echo ok` }],
    ["last, after line breaks", "run_command", { command: `echo ok${"\n".repeat(40)}rm DANGER` }],
    ["first, then a long line", "run_command", { command: `rm DANGER; echo ${"x".repeat(5000)}` }],
    ["last, after many spaces", "run_command", { command: `echo ok${" ".repeat(5000)}; rm DANGER` }],
    ["at the end of a long path", "delete_file", { path: `${"a/".repeat(1500)}DANGER` }],
  ])("shows both ends of what doesn't fit, and never has Yes chosen: %s", async (_, name, args) => {
    const t = start();
    ask(t, name, args);
    await vi.waitFor(() => expect(seen()).toContain("DANGER"));
    expect(seen()).toContain("not shown · PgDn");
    expect(seen()).toContain("❯ No");
    await read();
    await t.press("\r");
    expect(t.answers()).toEqual([["ask-t1", "deny"]]);
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["a command", "run_command", { command: lines(60, 30) }],
    ["what an MCP server's tool is given", "mcp__db__run", { a: lines(60, -1).split("\n"), z: "DANGER", b: lines(60, -1).split("\n") }],
    ["a new file", "write_file", { path: "a.sh", content: lines(80, 40) }],
  ])("pages through what is left out: %s", async (_, name, args) => {
    const t = start();
    ask(t, name, args);
    await vi.waitFor(() => expect(seen()).toContain("❯ No"));
    expect(seen()).not.toContain("DANGER");
    for (let k = 0; k < 9 && !seen().includes("DANGER"); k++) {
      await t.press("\x1b[6~");
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(seen()).toContain("DANGER");
    await read();
    // Gone to on purpose, a yes counts.
    await t.press("\x1b[D");
    if (seen().includes("Yes, and")) await t.press("\x1b[D");
    await t.press("\r");
    expect(t.answers()).toEqual([["ask-t1", "once"]]);
  });
});

it.each([0, 5, 15, 120])("takes no yes %d ms after the next question came, drawn or not", async (gap) => {
  const t = start();
  t.asks("t1", "delete_file", { path: "a.ts" });
  await vi.waitFor(() => expect(shown).toContain("a.ts"));
  await read();
  await t.press("\r");
  t.waits(null);
  t.asks("t2", "run_command", { command: "git push --force" });
  if (gap) await new Promise((r) => setTimeout(r, gap));
  await t.press("\r");
  expect(t.answers()).toEqual([["ask-t1", "once"]]);
});

it("takes a pasted picture out with its name, and back in with it", async () => {
  const file = path.join(home, "shot.png");
  // The smallest PNG: one pixel.
  writeFileSync(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  const t = start();
  await t.press(`\x1b[200~${file}\x1b[201~`);
  await vi.waitFor(() => expect(seen()).toContain("@shot.png"));
  // Ctrl+U clears the line, and the picture goes with its name.
  await t.press("\x15");
  await t.press("one");
  await t.press("\r");
  const messages = () => t.sent.flatMap((c) => (c.type === "session.send" ? [c] : []));
  await vi.waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0].attachments).toBeUndefined();
  await t.press(`\x1b[200~${file}\x1b[201~`);
  await vi.waitFor(() => expect(seen()).toContain("@shot.png"));
  await t.press("\x15");
  // The space closes the list of files that the @ opens.
  await t.press("see @shot.png ");
  await t.press("\r");
  await vi.waitFor(() => expect(messages()).toHaveLength(2));
  expect(messages()[1].attachments?.map((a) => a.name)).toEqual(["shot.png"]);
});
