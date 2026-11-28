import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { DEFAULT_CODE_SETTINGS } from "./code-settings";
import { MAX_BACKGROUND_SUBAGENTS, createHost, type HostEnv } from "./host";
import type { AgentItem } from "./loop";
import { applyEvent, emptyView, type CodeSession, type HostView, type RunContext } from "./protocol";

// Subagents in the background (docs/product/desktop.md#subagents-in-the-background): the `task` call returns at once,
// the subagent outlives the turn, and its report reaches the agent like a background command's ending.

const project: CodeProject = { id: "p1", name: "proj", root: "/proj", network: true, addedAt: 0 };
const ctx: RunContext = { project, model: "m", contextTokens: 32_000, sandbox: true, platform: "darwin" };
type Reply = { text?: string; calls?: { name: string; args: unknown }[] };
type Body = { messages: { role: string; content: unknown }[] };

const settle = async () => {
  for (let k = 0; k < 20; k++) await new Promise((r) => setTimeout(r, 0));
};

/**
 * A host whose model answers the main agent from `main` and every subagent with one read and then `report`. A subagent's
 * report waits for `finish()`, so a test can see what happens while it is still running.
 */
function setup(main: Reply[], o: { stored?: CodeSession[]; mainWaitsAt?: number; commandEnded?: string } = {}) {
  const report = "Found it in a.ts:3.";
  const { stored = [], mainWaitsAt = -1 } = o;
  let endedAsked = 0;
  let i = 0;
  const mainBodies: Body[] = [];
  const subBodies: Body[] = [];
  const saved = new Map<string, CodeSession>(stored.map((x) => [x.id, x]));
  let open: () => void = () => undefined;
  const gate = new Promise<void>((r) => (open = r));
  let reported: () => void = () => undefined;
  const subReported = new Promise<void>((r) => (reported = r));
  const env: HostEnv = {
    call: async <T,>(channel: string) => {
      if (channel === "code:checkpoint") return "snap" as T;
      if (channel === "code:tool") return { output: "ok" } as T;
      if (channel === "code:custom") return { skills: [], commands: [] } as T;
      if (channel === "code:mcp-tools") return { servers: [] } as T;
      // After the first ask, a background command has always just ended (when the test sets one).
      if (channel === "code:background-ended") return (endedAsked++ > 0 && o.commandEnded ? [o.commandEnded] : []) as T;
      if (channel === "code:nested-instructions") return [] as T;
      return null as T;
    },
    complete: async (raw: Record<string, unknown>, h: StreamHandlers) => {
      const body = raw as unknown as Body;
      const isSub = String(body.messages[0]?.content).includes("subagent in NeuralGTR Code");
      let r: Reply;
      if (isSub) {
        subBodies.push(body);
        const done = body.messages.some((m) => m.role === "tool");
        if (done) await gate;
        r = done ? { text: report } : { calls: [{ name: "read_file", args: { path: "a.ts" } }] };
        if (done) setTimeout(reported, 0);
      } else {
        if (i === mainWaitsAt) await subReported.then(settle);
        mainBodies.push(body);
        r = main[i++] ?? { text: "done" };
      }
      if (r.text) h.onDelta(r.text);
      h.onFinish(
        "stop",
        null,
        (r.calls ?? []).map((c, k) => ({ id: `${isSub ? "s" : "m"}${i}_${k}_${subBodies.length}`, name: c.name, arguments: JSON.stringify(c.args) })),
      );
    },
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => undefined },
    store: { loadAll: async () => [...saved.values()], put: async (s) => void saved.set(s.id, s), delete: async (id) => void saved.delete(id) },
  };
  const host = createHost(env);
  let view: HostView = emptyView();
  host.subscribe((ev) => (view = applyEvent(view, ev)));
  return {
    host,
    view: () => view,
    mainBodies,
    subBodies,
    finish: () => open(),
  };
}

const session: CodeSession = { id: "s1", projectId: "p1", title: "New session", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "auto-edit" };
const tasks = (items: AgentItem[]) => items.filter((it): it is Extract<AgentItem, { kind: "tool" }> => it.kind === "tool" && it.name === "task");
const bgTask = (description: string) => ({ name: "task", args: { description, prompt: `Find where ${description}.`, background: true } });
const sent = (b: Body) => JSON.stringify(b.messages);

describe("subagents in the background", () => {
  it("returns at once, outlives the turn, and its report comes with the next message", async () => {
    const t = setup([{ calls: [bgTask("x is set")] }, { text: "Started it; I'll look at the rest meanwhile." }, { text: "It found a.ts:3." }]);
    await t.host.handle({ type: "session.create", session });
    await t.host.handle({ type: "session.send", id: "s1", text: "find x in the background", ctx });

    // The turn is over while the subagent still runs: its call returned a "started" result, its steps show under it.
    let [task] = tasks(t.view().sessions.s1.items);
    expect(t.view().running.s1).toBeUndefined();
    expect(task.status).toBe("done");
    expect(task.background?.status).toBe("running");
    expect(task.output).toMatch(/Started in the background/);
    expect(task.sub?.some((s) => s.kind === "tool" && s.name === "read_file")).toBe(true);
    expect(sent(t.mainBodies[1])).toMatch(/Started in the background/);

    t.finish();
    await settle();
    [task] = tasks(t.view().sessions.s1.items);
    // The report ends with the subagent's id, so the agent can give it more work later (task with resume).
    expect(task.background).toEqual({ status: "done", report: expect.stringMatching(/^Found it in a\.ts:3\.\n\n\[Subagent id: sa-\w+\. /) });
    expect(task.subagent).toMatchObject({ agent: "explore" });
    expect(t.view().sessions.s1.unread).toBe(true);

    // Told once, with the next message, like a background command that ended while the session was idle.
    await t.host.handle({ type: "session.send", id: "s1", text: "what did it find?", ctx });
    expect(sent(t.mainBodies[2])).toMatch(/The background subagent \\"x is set\\" ended\. Its report:\\nFound it in a\.ts:3\./);
    // A subagent has no output to read with read_background, so the note doesn't suggest it.
    const note = t.mainBodies[2].messages.find((m) => String(m.content).includes("background subagent"));
    expect(String(note?.content)).not.toMatch(/read_background/);
    expect(tasks(t.view().sessions.s1.items)[0].background?.status).toBe("done");
  });

  it("reports at the next step when it ends while the turn still runs", async () => {
    // The main agent's second step waits until the subagent has ended, so its third step is where it hears of it.
    const t = setup([{ calls: [bgTask("y is read")] }, { calls: [{ name: "read_file", args: { path: "b.ts" } }] }, { text: "done" }], { mainWaitsAt: 1 });
    await t.host.handle({ type: "session.create", session });
    const turn = t.host.handle({ type: "session.send", id: "s1", text: "go", ctx });
    t.finish();
    await turn;
    expect(t.mainBodies).toHaveLength(3);
    expect(sent(t.mainBodies[1])).not.toMatch(/background subagent/);
    expect(sent(t.mainBodies[2])).toMatch(/The background subagent \\"y is read\\" ended/);
  });

  it(`starts at most ${MAX_BACKGROUND_SUBAGENTS} at a time in a session`, async () => {
    const many = Array.from({ length: MAX_BACKGROUND_SUBAGENTS + 1 }, (_, k) => bgTask(`part ${k}`));
    const t = setup([{ calls: many }]);
    await t.host.handle({ type: "session.create", session });
    await t.host.handle({ type: "session.send", id: "s1", text: "split it up", ctx });
    const all = tasks(t.view().sessions.s1.items);
    expect(all.map((x) => x.background?.status ?? x.status)).toEqual([...Array(MAX_BACKGROUND_SUBAGENTS).fill("running"), "error"]);
    expect(all.at(-1)?.output).toMatch(/already running/);
    t.finish();
    await settle();
  });

  it("stops with the session, even when no turn runs, and the agent isn't told of a stopped one", async () => {
    const t = setup([{ calls: [bgTask("z")] }, { text: "ok" }, { text: "ok" }]);
    await t.host.handle({ type: "session.create", session });
    await t.host.handle({ type: "session.send", id: "s1", text: "go", ctx });
    await t.host.handle({ type: "session.stop", id: "s1" });
    t.finish();
    await settle();
    expect(tasks(t.view().sessions.s1.items)[0].background?.status).toBe("stopped");
    await t.host.handle({ type: "session.send", id: "s1", text: "next", ctx });
    expect(sent(t.mainBodies.at(-1)!)).not.toMatch(/background subagent/);
  });

  it("never takes the main turn's background endings", async () => {
    const ended = "Background command bg9 (npm run dev) exited with code 1.";
    const t = setup([{ calls: [bgTask("w")] }, { text: "ok" }], { commandEnded: ended });
    await t.host.handle({ type: "session.create", session });
    await t.host.handle({ type: "session.send", id: "s1", text: "go", ctx });
    t.finish();
    await settle();
    expect(t.subBodies.length).toBe(2);
    for (const b of t.subBodies) expect(sent(b)).not.toContain("bg9");
    expect(sent(t.mainBodies[1])).toContain("bg9");
    expect(sent(t.mainBodies[1])).toContain("Read the output with read_background");
  });

  it("shows as stopped after the app closed while it ran", async () => {
    const running: AgentItem = { kind: "tool", id: "t", callId: "c", name: "task", args: {}, status: "done", output: "", sub: [], background: { status: "running" } };
    const t = setup([], { stored: [{ ...session, items: [running] }] });
    await t.host.load();
    const [task] = tasks(t.view().sessions.s1.items);
    expect(task.background?.status).toBe("stopped");
  });
});
