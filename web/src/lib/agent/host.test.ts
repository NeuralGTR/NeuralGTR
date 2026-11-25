import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { DEFAULT_CODE_SETTINGS } from "./code-settings";
import { createHost, type HostEnv } from "./host";
import type { AgentItem } from "./loop";
import { applyEvent, emptyView, firstChange, type CodeSession, type HostEvent, type HostView, type RunContext } from "./protocol";

const project: CodeProject = { id: "p1", name: "proj", root: "/proj", network: true, addedAt: 0 };
const ctx: RunContext = { project, model: "m", contextTokens: 32_000, sandbox: true, platform: "darwin" };

type Step = { text?: string; calls?: { name: string; args: unknown }[] };

/**
 * A host with a scripted model and a fake desktop app. `gate` holds the model's next answer until released, so a test
 * can act while a turn is running.
 */
function setup(steps: Step[], over: Partial<HostEnv> = {}) {
  let i = 0;
  const bodies: Record<string, unknown>[] = [];
  const calls: { channel: string; arg: unknown }[] = [];
  const saved = new Map<string, CodeSession>();
  const rules: Record<string, string[]> = {};
  let release: (() => void) | null = null;
  let held = false;
  const env: HostEnv = {
    call: async <T,>(channel: string, arg?: unknown) => {
      calls.push({ channel, arg });
      if (channel === "code:checkpoint") return `snap${calls.length}` as T;
      if (channel === "code:tool") return { output: "ok" } as T;
      if (channel === "code:custom") return { skills: [], commands: [] } as T;
      if (channel === "code:mcp-tools") return { servers: [] } as T;
      if (channel === "code:background-ended" || channel === "code:restore" || channel === "code:nested-instructions") return [] as T;
      if (channel === "code:hooks-turn-end") return { feedback: null, notes: [] } as T;
      return null as T;
    },
    complete: async (body: Record<string, unknown>, h: StreamHandlers) => {
      bodies.push(body);
      if (held) await new Promise<void>((r) => (release = r));
      const s = steps[i++] ?? { text: "done" };
      if (s.text) h.onDelta(s.text);
      h.onFinish(
        "stop",
        null,
        (s.calls ?? []).map((c, k) => ({ id: `call${i}_${k}`, name: c.name, arguments: JSON.stringify(c.args) })),
      );
    },
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false }),
    skillsOff: () => new Set(),
    rules: { read: (p, k) => rules[`${p}:${k}`] ?? [], write: (p, k, list) => void (rules[`${p}:${k}`] = [...list]) },
    store: { loadAll: async () => [], put: async (s) => void saved.set(s.id, s), delete: async (id) => void saved.delete(id) },
    ...over,
  };
  const host = createHost(env);
  const events: HostEvent[] = [];
  let view: HostView = emptyView();
  host.subscribe((ev) => {
    events.push(ev);
    view = applyEvent(view, ev);
  });
  return {
    host,
    events,
    view: () => view,
    bodies,
    calls,
    rules,
    saved,
    hold: () => void (held = true),
    release: () => {
      held = false;
      release?.();
    },
  };
}

const session = (over: Partial<CodeSession> = {}): CodeSession => ({
  id: "s1",
  projectId: "p1",
  title: "New session",
  createdAt: 0,
  updatedAt: 0,
  items: [],
  todos: [],
  mode: "ask",
  ...over,
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const kinds = (items: AgentItem[]) => items.map((it) => it.kind);

describe("protocol", () => {
  it("finds the first changed item by reference", () => {
    const a: AgentItem = { kind: "error", id: "a", text: "a" };
    const b: AgentItem = { kind: "error", id: "b", text: "b" };
    expect(firstChange([a, b], [a, b])).toBe(2);
    expect(firstChange([a, b], [a, { ...b }])).toBe(1);
    expect(firstChange([a], [a, b])).toBe(1);
    expect(firstChange([a, b], [])).toBe(0);
  });

  it("ignores events the client already has, so a replay after reconnecting is harmless", () => {
    const put: HostEvent = { type: "session.put", seq: 1, session: session() };
    const renamed: HostEvent = { type: "session.changed", seq: 2, id: "s1", change: { title: "x" } };
    const v = [put, renamed].reduce(applyEvent, emptyView());
    expect(v.sessions.s1.title).toBe("x");
    expect([put, renamed].reduce(applyEvent, v)).toBe(v);
  });
});

describe("agent host", () => {
  it("runs a turn and the client's view matches the host's sessions item for item", async () => {
    const t = setup([{ text: "Reading.", calls: [{ name: "read_file", args: { path: "a.ts" } }] }, { text: "All good." }]);
    await t.host.handle({ type: "session.create", session: session() });
    await t.host.handle({ type: "session.send", id: "s1", text: "check a.ts", ctx });
    const s = t.view().sessions.s1;
    expect(kinds(s.items)).toEqual(["checkpoint", "user", "assistant", "tool", "assistant"]);
    expect(s.title).toBe("check a.ts");
    expect(s.model).toBe("m");
    expect(t.view().running.s1).toBeUndefined();
    // Item deltas, not whole lists: later events start past the items that didn't change.
    const froms = t.events.flatMap((e) => (e.type === "session.changed" && e.items ? [e.items.from] : []));
    expect(Math.max(...froms)).toBeGreaterThan(0);
    // Seqs grow by one, so a client can ask for everything after the last one it saw.
    expect(t.events.map((e) => e.seq)).toEqual(t.events.map((_, k) => k + 1));
  });

  it("takes a new session before any await, so the caller can open it at once", () => {
    const t = setup([]);
    void t.host.handle({ type: "session.create", session: session() });
    expect(t.view().sessions.s1).toBeDefined();
  });

  it("waits for an answer; Always in ask mode moves the session to auto-edit", async () => {
    const t = setup([{ calls: [{ name: "edit_file", args: { path: "a.ts", old: "x", new: "y" } }] }, { text: "Edited." }]);
    await t.host.handle({ type: "session.create", session: session() });
    const turn = t.host.handle({ type: "session.send", id: "s1", text: "edit", ctx });
    for (let k = 0; k < 20 && !t.view().running.s1?.pending; k++) await tick();
    const pending = t.view().running.s1?.pending;
    expect(pending).toBeTruthy();
    await t.host.handle({ type: "session.answer", id: "s1", approval: "always" });
    await turn;
    expect(t.view().sessions.s1.mode).toBe("auto-edit");
    expect(t.calls.some((c) => c.channel === "code:tool")).toBe(true);
  });

  it("saves Always for a command as a project rule", async () => {
    const t = setup([{ calls: [{ name: "run_command", args: { command: "npm test" } }] }, { text: "Passed." }]);
    await t.host.handle({ type: "session.create", session: session() });
    const turn = t.host.handle({ type: "session.send", id: "s1", text: "test", ctx });
    for (let k = 0; k < 20 && !t.view().running.s1?.pending; k++) await tick();
    await t.host.handle({ type: "session.answer", id: "s1", approval: "always" });
    await turn;
    expect(t.rules["p1:allow"]).toEqual(["npm test"]);
    expect(t.view().sessions.s1.mode).toBe("ask");
  });

  it("adds a steered message to the running turn before its next step", async () => {
    const t = setup([{ calls: [{ name: "read_file", args: { path: "a.ts" } }] }, { text: "Done." }]);
    await t.host.handle({ type: "session.create", session: session() });
    t.hold();
    const turn = t.host.handle({ type: "session.send", id: "s1", text: "go", ctx });
    for (let k = 0; k < 20 && !t.bodies.length; k++) await tick();
    expect(await t.host.handle({ type: "session.steer", id: "s1", text: "also b.ts" })).toBe(true);
    expect(t.view().running.s1?.queue).toHaveLength(1);
    t.release();
    await turn;
    const users = t.view().sessions.s1.items.filter((it) => it.kind === "user");
    expect(users.map((u) => u.kind === "user" && u.text)).toEqual(["go", "also b.ts"]);
    expect(await t.host.handle({ type: "session.steer", id: "s1", text: "late" })).toBe(false);
  });

  it("stops a turn, denying the pending call and ending it", async () => {
    const t = setup([{ calls: [{ name: "edit_file", args: { path: "a.ts", old: "x", new: "y" } }] }]);
    await t.host.handle({ type: "session.create", session: session() });
    const turn = t.host.handle({ type: "session.send", id: "s1", text: "edit", ctx });
    for (let k = 0; k < 20 && !t.view().running.s1?.pending; k++) await tick();
    await t.host.handle({ type: "session.stop", id: "s1" });
    await turn;
    expect(t.view().running.s1).toBeUndefined();
    expect(t.calls.some((c) => c.channel === "code:tool")).toBe(false);
  });

  it("rewinds to a checkpoint, but not while another session works in the same folder", async () => {
    const t = setup([{ text: "One." }]);
    await t.host.handle({ type: "session.create", session: session() });
    await t.host.handle({ type: "session.send", id: "s1", text: "first", ctx });
    const cp = t.view().sessions.s1.items[0];
    expect(cp.kind).toBe("checkpoint");

    await t.host.handle({ type: "session.create", session: session({ id: "s2" }) });
    t.hold();
    const other = t.host.handle({ type: "session.send", id: "s2", text: "busy", ctx });
    for (let k = 0; k < 20 && !t.view().running.s2; k++) await tick();
    await expect(t.host.handle({ type: "session.rewind", id: "s1", itemId: cp.id, project })).rejects.toThrow(/working in this folder/);
    t.release();
    await other;

    expect(await t.host.handle({ type: "session.rewind", id: "s1", itemId: cp.id, project })).toBe("first");
    expect(t.view().sessions.s1.items).toEqual([]);
    expect(t.calls.filter((c) => c.channel === "code:restore")).toHaveLength(1);
  });

  it("remembers the working mode across plan mode and returns to it when the plan is approved", async () => {
    const t = setup([{ text: "On it." }]);
    await t.host.handle({ type: "session.create", session: session({ mode: "auto-edit" }) });
    await t.host.handle({ type: "session.set", id: "s1", set: { mode: "plan" } });
    expect(t.view().sessions.s1.workMode).toBe("auto-edit");
    await t.host.handle({ type: "session.approve-plan", id: "s1", ctx });
    expect(t.view().sessions.s1.mode).toBe("auto-edit");
  });

  it("loads saved sessions with unfinished tools marked stopped, and deletes them from the store", async () => {
    const stale = session({
      items: [{ kind: "tool", id: "t", callId: "c", name: "run_command", args: {}, status: "running" } as AgentItem],
    });
    const t = setup([], { store: { loadAll: async () => [stale], put: async () => undefined, delete: async () => undefined } });
    await t.host.load();
    const it0 = t.view().sessions.s1.items[0];
    expect(t.view().loaded).toBe(true);
    expect(it0.kind === "tool" && it0.status).toBe("stopped");
    await t.host.handle({ type: "session.delete", id: "s1" });
    expect(t.view().sessions.s1).toBeUndefined();
  });
});
