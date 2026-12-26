import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { client as acpClient, methods, ndJsonStream, type ClientContext, type RequestPermissionRequest, type RequestPermissionResponse, type SessionUpdate } from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ModelInfo } from "@/lib/chat/api-client";
import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost, type HostEnv } from "@/lib/agent/host";
import { runScriptInHost } from "@/lib/agent/node/script-engine";
import type { CodeSession } from "@/lib/agent/protocol";

import type { McpServer } from "../src/code/mcp";
import { clientServers, fileLink, promptContent, serveAcp } from "./acp";
import { asCodeProject, openFolders } from "./projects";

/** A model that answers with the next step of its script: text, or tool calls. */
type Step = { text?: string; calls?: { name: string; args: unknown }[]; wait?: Promise<void>; error?: string };

const MODELS = [{ id: "m-one", context_length: 100_000 }, { id: "m-two", context_length: 50_000 }] as ModelInfo[];
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const c of closers.splice(0)) c();
  vi.unstubAllEnvs();
});

/** The real agent, host and tools over the real wire format, with an editor on the other end. */
async function editor(o: { steps?: Step[]; saved?: CodeSession[]; root?: string; answer?: (q: RequestPermissionRequest) => RequestPermissionResponse | Promise<RequestPermissionResponse> } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-acp-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const root = o.root ?? path.join(dir, "site");
  if (!existsSync(root)) mkdirSync(root);
  const steps = [...(o.steps ?? [])];
  const asked: Parameters<HostEnv["complete"]>[0][] = [];
  const mcp = new Map<string, Record<string, McpServer>>();
  const folders = openFolders({ stateDir: path.join(dir, "state"), sandbox: false, plugins: false, askPlugin: () => null, askMcp: () => null, extraMcp: (id) => mcp.get(id) ?? {} });
  closers.push(() => folders.close());
  const rules: Record<string, string[]> = {};
  const stored = new Map((o.saved ?? []).map((s) => [s.id, s]));
  const host = createHost({
    app: "ngtr",
    call: folders.call,
    complete: async (body, h, signal) => {
      asked.push(body);
      const step = steps.shift() ?? { text: "Done." };
      if (step.wait) await Promise.race([step.wait, new Promise((_, no) => signal.addEventListener("abort", () => no(new DOMException("Aborted", "AbortError"))))]);
      if (step.error) throw new Error(step.error);
      if (step.text) h.onDelta(step.text);
      h.onFinish("stop", null, (step.calls ?? []).map((c, i) => ({ id: `call_${asked.length}_${i}`, name: c.name, arguments: JSON.stringify(c.args) })));
    },
    runScript: runScriptInHost,
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, hooks: false, team: false }),
    skillsOff: () => new Set(),
    rules: { read: (id) => rules[id] ?? [], write: (id, list) => void (rules[id] = [...list]) },
    store: { loadAll: async () => [...stored.values()], put: async (s) => void stored.set(s.id, s), delete: async (id) => void stored.delete(id) },
  });
  const toAgent = new TransformStream<Uint8Array, Uint8Array>();
  const toEditor = new TransformStream<Uint8Array, Uint8Array>();
  // The process's stdin: it ends when the editor does.
  let hangUp!: () => void;
  const gone = new Promise<void>((r) => (hangUp = r));
  const reader = toAgent.readable.getReader();
  const stdin = new ReadableStream<Uint8Array>({
    async pull(c) {
      const r = await Promise.race([reader.read(), gone]);
      if (r?.value) c.enqueue(r.value);
      else c.close();
    },
  });
  const served = serveAcp(ndJsonStream(toEditor.writable, stdin), {
    host,
    folders,
    version: "1.2.3",
    models: async () => MODELS,
    defaultModel: (m) => m[0]?.id ?? null,
    context: (p, model, models) => ({ project: asCodeProject(p), model, modelInfo: models.find((m) => m.id === model), contextTokens: 100_000, sandbox: false, platform: "darwin" }),
    mode: "ask",
    mcp,
  });
  const updates: { id: string; update: SessionUpdate }[] = [];
  const questions: RequestPermissionRequest[] = [];
  const connection = acpClient({ name: "editor" })
    .onNotification(methods.client.session.update, ({ params }) => void updates.push({ id: params.sessionId, update: params.update }))
    .onRequest(methods.client.session.requestPermission, async ({ params }) => {
      questions.push(params);
      return o.answer ? o.answer(params) : { outcome: { outcome: "selected", optionId: "once" } };
    })
    .connect(ndJsonStream(toAgent.writable, toEditor.readable));
  closers.push(() => connection.close());
  const agent: ClientContext = connection.agent;
  const init = await agent.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: {} });
  const start = () => agent.request(methods.agent.session.new, { cwd: root, mcpServers: [] });
  const say = (sessionId: string, text: string) => agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text }] });
  const of = <K extends SessionUpdate["sessionUpdate"]>(kind: K) => updates.map((u) => u.update).filter((u): u is Extract<SessionUpdate, { sessionUpdate: K }> => u.sessionUpdate === kind);
  const reply = () => of("agent_message_chunk").map((u) => (u.content.type === "text" ? u.content.text : "")).join("");
  return { init, agent, hangUp, root, dir, host, start, say, of, reply, updates, questions, asked, mcp, served, stored };
}

const pick = (optionId: string): RequestPermissionResponse => ({ outcome: { outcome: "selected", optionId } });

describe("ngtr acp", () => {
  it("says what it can do, and never asks the editor for a sign-in", async () => {
    const { init: r } = await editor();
    expect(r.protocolVersion).toBe(1);
    expect(r.agentInfo).toMatchObject({ title: "NeuralGTR Code", version: "1.2.3" });
    expect(r.agentCapabilities).toMatchObject({ loadSession: true, promptCapabilities: { image: true, embeddedContext: true }, mcpCapabilities: { http: true } });
    expect(r.authMethods).toEqual([]);
  });

  it("refuses a folder that is relative, missing, or the whole computer", async () => {
    const e = await editor();
    for (const cwd of ["site", path.join(e.root, "nope"), "/", os.homedir()])
      await expect(e.agent.request(methods.agent.session.new, { cwd, mcpServers: [] }), cwd).rejects.toMatchObject({ code: -32602 });
  });

  it("streams a reply, names the session after the first message and saves nothing before it", async () => {
    const e = await editor({ steps: [{ text: "Hello there." }] });
    const { sessionId, modes, configOptions } = await e.start();
    expect(modes?.currentModeId).toBe("ask");
    expect(configOptions?.map((c) => [c.id, c.currentValue])).toEqual([["mode", "ask"], ["model", "m-one"], ["variant", "default"]]);
    expect(e.host.snapshot().sessions[sessionId]).toBeUndefined();
    expect(await e.say(sessionId, "Say hello")).toEqual({ stopReason: "end_turn" });
    expect(e.reply()).toBe("Hello there.");
    expect(e.of("session_info_update").at(-1)?.title).toBe("Say hello");
    // The editor shows its own message; it isn't echoed.
    expect(e.of("user_message_chunk")).toEqual([]);
    await vi.waitFor(() => expect(e.of("available_commands_update")[0]?.availableCommands.map((c) => c.name)).toEqual(expect.arrayContaining(["plan", "compact"])));
    expect(e.of("available_commands_update")[0].availableCommands.map((c) => c.name)).not.toContain("import-skill");
  });

  it("asks before an edit, showing the change, and reports the diff after it", async () => {
    const e = await editor({ steps: [{ calls: [{ name: "write_file", args: { path: "a.txt", content: "new\n" } }] }, { text: "Written." }] });
    writeFileSync(path.join(e.root, "a.txt"), "old\n");
    const { sessionId } = await e.start();
    await e.say(sessionId, "Change a.txt");
    expect(e.questions).toHaveLength(1);
    const file = path.join(e.root, "a.txt");
    expect(e.questions[0].toolCall).toMatchObject({ kind: "edit", status: "pending", content: [{ type: "diff", path: file, oldText: "old\n", newText: "new\n" }], locations: [{ path: file }] });
    expect(e.questions[0].options.map((x) => x.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    expect(readFileSync(file, "utf8")).toBe("new\n");
    const done = e.of("tool_call_update").at(-1);
    expect(done).toMatchObject({ status: "completed", content: [{ type: "diff", path: file, oldText: "old\n", newText: "new\n" }] });
  });

  it.each([
    ["a no", () => pick("deny")],
    ["a cancelled question", (): RequestPermissionResponse => ({ outcome: { outcome: "cancelled" } })],
    ["an option that wasn't offered", () => pick("always-and-forever")],
    ["an editor that fails", () => Promise.reject(new Error("no window"))],
  ])("denies the call after %s", async (_name, answer) => {
    const e = await editor({ steps: [{ calls: [{ name: "write_file", args: { path: "a.txt", content: "x" } }] }, { text: "All right." }], answer });
    const { sessionId } = await e.start();
    expect(await e.say(sessionId, "Write it")).toEqual({ stopReason: "end_turn" });
    expect(existsSync(path.join(e.root, "a.txt"))).toBe(false);
    expect(e.of("tool_call_update").at(-1)?.status).toBe("failed");
  });

  it("offers always only with what it covers: a plain command by its prefix, never a chained one", async () => {
    const e = await editor({
      steps: [{ calls: [{ name: "run_command", args: { command: "echo one" } }] }, { calls: [{ name: "run_command", args: { command: "echo one two" } }] }, { calls: [{ name: "run_command", args: { command: "echo x; echo y" } }] }, { text: "ok" }],
      answer: (q) => pick(q.options.some((x) => x.optionId === "always") ? "always" : "deny"),
    });
    const { sessionId } = await e.start();
    await e.say(sessionId, "Echo");
    // The second command was covered by the first answer; the chained one was asked about, without an "always".
    expect(e.questions).toHaveLength(2);
    expect(e.questions[0].options[1].name).toContain("echo one");
    expect(e.questions[1].options.map((x) => x.optionId)).toEqual(["once", "deny"]);
  });

  it("asks about the call inside a script, not the script", async () => {
    const e = await editor({
      steps: [{ calls: [{ name: "run_script", args: { script: "for (const w of ['one', 'two']) await tools.run_command({ command: ['echo', w].join(' ') + '; true' });" } }] }, { text: "ok" }],
      answer: (q) => pick(q.options.at(-1)!.optionId),
    });
    const { sessionId } = await e.start();
    await e.say(sessionId, "Echo");
    // Declined, the script ends there. A chained command has no "always".
    expect(e.questions.map((q) => [q.toolCall.rawInput, q.options.map((x) => x.optionId)])).toEqual([[{ command: "echo one; true" }, ["once", "deny"]]]);
    expect(e.of("tool_call").some((c) => c.toolCallId === e.questions[0].toolCall.toolCallId)).toBe(true);
  });

  it("puts the whole of what would run in the question", async () => {
    const command = `echo ok\ngit push --force; echo "\u202e"`;
    const e = await editor({ steps: [{ calls: [{ name: "run_command", args: { command } }] }, { text: "ok" }], answer: () => pick("deny") });
    await e.say((await e.start()).sessionId, "Echo");
    expect(e.questions[0].toolCall).toMatchObject({ title: "echo ok …", content: [{ type: "content", content: { type: "text", text: '```\necho ok\ngit push --force; echo "<U+202E>"\n```' } }] });
  });

  it("never lets the editor answer for a secret", async () => {
    const e = await editor({ steps: [{ calls: [{ name: "request_secret", args: { name: "API_KEY", reason: "deploy" } }] }, { text: "ok" }] });
    const { sessionId } = await e.start();
    await e.say(sessionId, "Deploy");
    expect(e.questions).toEqual([]);
    expect(e.of("tool_call_update").at(-1)?.status).toBe("failed");
  });

  it("stops a turn: cancelled, not an error, and a late yes runs nothing", async () => {
    let answer!: (r: RequestPermissionResponse) => void;
    const e = await editor({ steps: [{ calls: [{ name: "write_file", args: { path: "a.txt", content: "x" } }] }], answer: () => new Promise((r) => (answer = r)) });
    const { sessionId } = await e.start();
    const turn = e.say(sessionId, "Write it");
    await vi.waitFor(() => expect(e.questions).toHaveLength(1));
    await e.agent.notify(methods.agent.session.cancel, { sessionId });
    expect(await turn).toEqual({ stopReason: "cancelled" });
    answer(pick("once"));
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(path.join(e.root, "a.txt"))).toBe(false);
  });

  it("stops while the model is thinking, and refuses a second prompt meanwhile", async () => {
    const e = await editor({ steps: [{ wait: new Promise(() => {}) }] });
    const { sessionId } = await e.start();
    const turn = e.say(sessionId, "Think");
    await vi.waitFor(() => expect(e.asked).toHaveLength(1));
    await expect(e.say(sessionId, "And this")).rejects.toMatchObject({ code: -32602 });
    await e.agent.notify(methods.agent.session.cancel, { sessionId });
    expect(await turn).toEqual({ stopReason: "cancelled" });
  });

  it("answers a failed turn with its error, once", async () => {
    const e = await editor({ steps: [{ error: "The key is wrong." }] });
    const { sessionId } = await e.start();
    await expect(e.say(sessionId, "Hi")).rejects.toMatchObject({ message: expect.stringContaining("The key is wrong.") });
    expect(e.reply()).not.toContain("The key is wrong.");
  });

  it("puts a proposed plan to the editor, and carries it out only after a yes", async () => {
    const plan: Step = { calls: [{ name: "propose_plan", args: { plan: "1. Write a.txt" } }] };
    const no = await editor({ steps: [plan], answer: () => pick("keep") });
    const first = await no.start();
    await no.agent.request(methods.agent.session.setMode, { sessionId: first.sessionId, modeId: "plan" });
    expect(await no.say(first.sessionId, "Plan it")).toEqual({ stopReason: "end_turn" });
    expect(no.asked).toHaveLength(1);
    expect(no.host.snapshot().sessions[first.sessionId].mode).toBe("plan");

    const yes = await editor({ steps: [plan, { text: "Carried out." }], answer: () => pick("approve") });
    const { sessionId } = await yes.start();
    await yes.agent.request(methods.agent.session.setMode, { sessionId, modeId: "plan" });
    await yes.say(sessionId, "Plan it");
    expect(yes.questions[0].toolCall).toMatchObject({ kind: "switch_mode", content: [{ content: { text: "1. Write a.txt" } }] });
    expect(yes.reply()).toContain("Carried out.");
    expect(yes.of("current_mode_update").at(-1)?.currentModeId).toBe("ask");
  });

  it("keeps modes and options in step, and refuses a value that isn't offered", async () => {
    const e = await editor({ steps: [{ text: "ok" }] });
    const { sessionId } = await e.start();
    const r = await e.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: "mode", value: "auto-edit" });
    expect(r.configOptions[0].currentValue).toBe("auto-edit");
    await vi.waitFor(() => expect(e.of("current_mode_update").at(-1)?.currentModeId).toBe("auto-edit"));
    await e.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: "model", value: "m-two" });
    await e.agent.request(methods.agent.session.setConfigOption, { sessionId, configId: "variant", value: "deep" });
    await e.say(sessionId, "Hi");
    expect(e.asked[0]).toMatchObject({ model: "m-two", reasoning_effort: "high" });
    for (const [configId, value] of [["mode", "root"], ["model", "m-three"], ["nope", "x"]])
      await expect(e.agent.request(methods.agent.session.setConfigOption, { sessionId, configId, value })).rejects.toMatchObject({ code: -32602 });
    await expect(e.agent.request(methods.agent.session.setMode, { sessionId, modeId: "root" })).rejects.toMatchObject({ code: -32602 });
  });

  it("replays a session on load, not on resume, and only in its own folder", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-acp-saved-"));
    closers.push(() => rmSync(dir, { recursive: true, force: true }));
    const other = path.join(dir, "other");
    mkdirSync(other);
    const saved = {
      id: "s1", projectId: `local:${dir}`, title: "Old work", createdAt: 1, updatedAt: 2, todos: [], mode: "ask", model: "m-one",
      items: [
        { kind: "user", id: "u1", text: "the filled prompt", command: "/fix it", at: 1 },
        { kind: "user", id: "u2", text: "an app's note", auto: "hook", at: 1 },
        { kind: "assistant", id: "a1", text: "Fixed.", reasoning: "Let me see.", calls: [], at: 1 },
      ],
    } as CodeSession;
    const e = await editor({ saved: [saved], root: dir });
    expect((await e.agent.request(methods.agent.session.list, { cwd: dir })).sessions).toEqual([{ sessionId: "s1", cwd: dir, title: "Old work", updatedAt: new Date(2).toISOString() }]);
    expect((await e.agent.request(methods.agent.session.list, { cwd: other })).sessions).toEqual([]);
    for (const method of [methods.agent.session.load, methods.agent.session.resume] as const)
      await expect(e.agent.request(method, { sessionId: "s1", cwd: other, mcpServers: [] })).rejects.toMatchObject({ code: -32002 });
    await e.agent.request(methods.agent.session.resume, { sessionId: "s1", cwd: dir, mcpServers: [] });
    expect(e.reply()).toBe("");
    await e.agent.request(methods.agent.session.load, { sessionId: "s1", cwd: dir, mcpServers: [] });
    expect(e.of("user_message_chunk").map((u) => u.content)).toEqual([{ type: "text", text: "/fix it" }]);
    expect(e.of("agent_thought_chunk").map((u) => u.content)).toEqual([{ type: "text", text: "Let me see." }]);
    expect(e.reply()).toBe("Fixed.");
    // What was replayed isn't sent again with the next turn.
    await e.say("s1", "Go on");
    expect(e.reply()).toBe("Fixed.Done.");
  });

  it("starts the MCP servers the editor passes, for as long as its session is open, and asks before their tools", async () => {
    const script = `
      const { createInterface } = require("node:readline");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const m = JSON.parse(line);
        if (m.id === undefined) return;
        const result = m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } }
          : m.method === "tools/list" ? { tools: [{ name: "greet", description: "Greets", inputSchema: { type: "object" } }] }
          : { content: [{ type: "text", text: "hello " + process.env.WHO }] };
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
      });`;
    const e = await editor({ steps: [{ calls: [{ name: "mcp__my-tools__greet", args: {} }] }, { text: "ok" }] });
    const { sessionId } = await e.agent.request(methods.agent.session.new, { cwd: e.root, mcpServers: [{ name: "my tools", command: process.execPath, args: ["-e", script], env: [{ name: "WHO", value: "editor" }] }] });
    await e.say(sessionId, "Greet");
    expect(e.questions).toHaveLength(1);
    expect(e.questions[0].options[1]).toMatchObject({ kind: "allow_always", name: expect.stringContaining("greet") });
    expect(JSON.stringify(e.of("tool_call_update").at(-1)?.content)).toContain("hello editor");
    expect(Object.keys(e.mcp.get(`local:${e.root}`)!)).toEqual(["my-tools"]);
    await e.agent.request(methods.agent.session.close, { sessionId });
    expect(e.mcp.get(`local:${e.root}`)).toEqual({});
  });

  it("closes and deletes sessions; an unknown one is an error to prompt and nothing to close", async () => {
    const e = await editor({ steps: [{ text: "ok" }] });
    const { sessionId } = await e.start();
    await e.say(sessionId, "Hi");
    await e.agent.request(methods.agent.session.close, { sessionId });
    await e.agent.request(methods.agent.session.close, { sessionId });
    await expect(e.say(sessionId, "Hi")).rejects.toMatchObject({ code: -32002 });
    await e.agent.request(methods.agent.session.delete, { sessionId });
    expect(e.host.snapshot().sessions[sessionId]).toBeUndefined();
  });

  it("runs slash commands as ngtr does, and says which ones need the app", async () => {
    const e = await editor({ steps: [{ text: "ok" }] });
    const { sessionId } = await e.start();
    await e.say(sessionId, "/auto-edit");
    expect(e.asked).toHaveLength(0);
    expect(e.of("current_mode_update").at(-1)?.currentModeId).toBe("auto-edit");
    await e.say(sessionId, "/import-skill");
    expect(e.reply()).toContain("/import-skill");
    expect(e.asked).toHaveLength(0);
    await e.say(sessionId, "/plan add a page");
    expect(e.host.snapshot().sessions[sessionId]).toMatchObject({ mode: "plan" });
    expect(e.asked).toHaveLength(1);
  });

  it("stops its turns when the editor goes away", async () => {
    const e = await editor({ steps: [{ wait: new Promise(() => {}) }] });
    const { sessionId } = await e.start();
    void e.say(sessionId, "Think").catch(() => undefined);
    await vi.waitFor(() => expect(e.asked).toHaveLength(1));
    e.hangUp();
    await e.served;
    await vi.waitFor(() => expect(e.host.snapshot().running[sessionId]).toBeUndefined());
  });
});

describe("what a prompt carries", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "acp-prompt-"));
  writeFileSync(path.join(root, "a b.ts"), "one\ntwo\nthree\n");
  const uri = pathToFileURL(path.join(root, "a b.ts")).href;

  it("reads a linked file and the lines it names", async () => {
    expect(fileLink(`${uri}#L2:3`)).toEqual({ file: path.join(root, "a b.ts"), lines: { from: 2, to: 3 } });
    expect(fileLink("https://example.com/a.ts")).toBeNull();
    const r = await promptContent([{ type: "text", text: "Look at " }, { type: "resource_link", name: "a b.ts", uri: `${uri}#L2` }, { type: "resource_link", name: "page", uri: "https://example.com/x" }], root);
    expect(r.text).toBe("Look at a b.ts#L2-2https://example.com/x");
    expect(r.attachments).toMatchObject([{ name: "a b.ts#L2-2", kind: "text", text: expect.stringContaining("two") }]);
    expect(r.attachments[0].text).not.toContain("three");
  });

  it("takes text and pictures the editor sends, and refuses what isn't one", async () => {
    const r = await promptContent([{ type: "resource", resource: { uri, text: "unsaved text" } }, { type: "image", mimeType: "image/png", data: PNG }], root);
    expect(r.attachments).toMatchObject([{ kind: "text", text: "unsaved text" }, { kind: "image", dataUrl: expect.stringMatching(/^data:image\/jpeg;base64,/) }]);
    for (const block of [
      { type: "image", mimeType: "image/svg+xml", data: "PHN2Zz4=" },
      { type: "image", mimeType: "image/png", data: "bm90IGEgcG5n" },
      { type: "image", mimeType: "image/png", data: "A".repeat(12 * 1024 * 1024) },
      { type: "audio", mimeType: "audio/wav", data: "AAAA" },
      { type: "resource", resource: { uri, blob: "AAAA", mimeType: "application/zip" } },
    ] as const)
      await expect(promptContent([block], root), block.type).rejects.toMatchObject({ code: -32602 });
  });
});

describe("an editor's MCP servers", () => {
  it("get names a tool can carry, one each", () => {
    const out = clientServers([
      { name: "My Files", command: "npx", args: ["-y", "x"], env: [{ name: "K", value: "v" }] },
      { name: "My  Files", command: "npx", args: [], env: [] },
      { type: "http", name: "a__b", url: "https://mcp.example/x", headers: [{ name: "X-Key", value: "v" }] },
    ]);
    expect(out).toEqual({
      "My-Files": { type: "stdio", command: "npx", args: ["-y", "x"], env: { K: "v" } },
      "My-Files-2": { type: "stdio", command: "npx", args: [], env: {} },
      a_b: { type: "http", url: "https://mcp.example/x", headers: { "X-Key": "v" } },
    });
  });
  it("are checked, and never repeated with their secrets in an error", () => {
    expect(() => clientServers([{ type: "sse", name: "old", url: "https://x.example", headers: [] }])).toThrow(/SSE/);
    const bad = () => clientServers([{ type: "http", name: "x", url: "https://user:hunter2@x.example", headers: [{ name: "K", value: "s3cret" }] }]);
    expect(bad).toThrow();
    try {
      bad();
    } catch (e) {
      expect(String(e)).not.toMatch(/hunter2|s3cret/);
    }
  });
});
