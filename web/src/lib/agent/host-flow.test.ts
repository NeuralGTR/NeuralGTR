import { afterEach, describe, expect, it, vi } from "vitest";

import { streamCompletion } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { replay } from "@/test/provider-replay";

import { DEFAULT_CODE_SETTINGS } from "./code-settings";
import { createHost, type HostEnv } from "./host";
import type { AgentItem } from "./loop";
import type { CodeSession, HostView, RunContext } from "./protocol";
import { createClient, type AgentClient, type Transport } from "./sdk";
import { serveHost, type ServerMessage } from "./wire";

/**
 * Whole flows through the agent host (docs/product/agent-host.md#tests): a client speaking agent-protocol/v1 as JSON
 * text, the real host and loop, a provider's recorded stream through the real adapter and page client
 * (src/test/provider-replay.ts), and a fake desktop app that records the tool calls it is asked to run and the
 * sessions it is asked to save. Nothing is scripted between the provider's bytes and what a client sees.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const project: CodeProject = { id: "p1", name: "proj", root: "/proj", network: true, addedAt: 0 };
const ctx: RunContext = { project, model: "test-model", contextTokens: 32_000, sandbox: true, platform: "darwin" };
const newSession = (): CodeSession => ({ id: "s1", projectId: "p1", title: "New session", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask" });

function desktop(answers: Record<string, unknown> = {}) {
  const toolCalls: unknown[] = [];
  const saved = new Map<string, CodeSession>();
  const env: HostEnv = {
    call: async <T>(channel: string, arg?: unknown) => {
      if (channel === "code:tool") {
        toolCalls.push(arg);
        return { output: "12 passed", exitCode: 0 } as T;
      }
      if (channel in answers) return answers[channel] as T;
      if (channel === "code:checkpoint") return "snap1" as T;
      if (channel === "code:custom") return { skills: [], commands: [] } as T;
      if (channel === "code:mcp-tools") return { servers: [] } as T;
      if (channel === "code:background-ended" || channel === "code:restore" || channel === "code:nested-instructions") return [] as T;
      if (channel === "code:hooks-turn-end") return { feedback: null, notes: [] } as T;
      return null as T;
    },
    complete: streamCompletion,
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => undefined },
    store: {
      loadAll: async () => [...saved.values()],
      put: async (s) => void saved.set(s.id, structuredClone(s)),
      delete: async (id) => void saved.delete(id),
    },
  };
  return { env, toolCalls, saved };
}

/** A client joined to the host the way stdio joins them: every message goes through JSON text. */
function connect(host: ReturnType<typeof createHost>): AgentClient {
  const fromHost = new Set<(m: ServerMessage) => void>();
  const conn = serveHost(host, (m) => {
    const copy = JSON.parse(JSON.stringify(m)) as ServerMessage;
    for (const fn of fromHost) fn(copy);
  });
  const transport: Transport = {
    send: (m) => conn.receive(JSON.stringify(m)),
    onMessage: (fn) => {
      fromHost.add(fn);
      return () => fromHost.delete(fn);
    },
  };
  return createClient(transport);
}

const until = async (client: AgentClient, ok: (v: HostView) => boolean) => {
  for (let k = 0; k < 200 && !ok(client.view()); k++) await new Promise((r) => setTimeout(r, 0));
  expect(ok(client.view())).toBe(true);
};
const shape = (items: AgentItem[]) => items.map((it) => (it.kind === "tool" ? `tool:${it.name}:${it.status}` : it.kind));

describe("agent host flows", () => {
  it("ask mode: the provider's command waits for the client's answer, runs once on the computer, and every view agrees", async () => {
    const provider = replay("anthropic-command", "anthropic");
    const app = desktop();
    const host = createHost(app.env);
    const client = connect(host);
    await client.connect();
    await client.command({ type: "session.create", session: newSession() });
    const turn = client.command({ type: "session.send", id: "s1", text: "run the tests", ctx });

    await until(client, (v) => !!v.running.s1?.pending);
    expect(app.toolCalls).toEqual([]);
    expect(shape(client.view().sessions.s1.items).at(-1)).toBe("tool:run_command:waiting");

    await client.command({ type: "session.answer", id: "s1", approval: "once" });
    await turn;
    await until(client, (v) => !v.running.s1);

    const s = client.view().sessions.s1;
    expect(shape(s.items)).toEqual(["checkpoint", "user", "assistant", "tool:run_command:done", "assistant"]);
    expect(s.items.at(-1)).toMatchObject({ kind: "assistant", text: "All 12 tests pass.", usage: { input: 620, output: 8, cached: 280 } });
    expect(app.toolCalls).toHaveLength(1);
    expect(JSON.stringify(app.toolCalls[0])).toContain("npm test");
    // The command's output went back to the provider as the tool_use's result.
    expect(JSON.stringify(provider.requests[1].body.messages)).toMatch(/"tool_result","tool_use_id":"toolu_k1".*12 passed/);
    expect(provider.left()).toEqual([]);

    // What was saved is what the client shows, and a second client that connects afterwards catches up to the same.
    expect(app.saved.get("s1")?.items).toEqual(s.items);
    const late = connect(host);
    await late.connect();
    expect(late.view().sessions.s1.items).toEqual(s.items);
  });

  it("a declined command never reaches the computer, and the provider is told it was declined", async () => {
    const provider = replay("anthropic-command", "anthropic");
    const app = desktop();
    const client = connect(createHost(app.env));
    await client.connect();
    await client.command({ type: "session.create", session: newSession() });
    const turn = client.command({ type: "session.send", id: "s1", text: "run the tests", ctx });
    await until(client, (v) => !!v.running.s1?.pending);
    await client.command({ type: "session.answer", id: "s1", approval: "deny" });
    await turn;
    expect(app.toolCalls).toEqual([]);
    expect(shape(client.view().sessions.s1.items)).toContain("tool:run_command:denied");
    expect(JSON.stringify(provider.requests[1].body.messages)).toMatch(/"tool_use_id":"toolu_k1"[^}]*declined/);
  });

  it("a provider that refuses the key ends the turn with the error in the session, said once, and the host takes the next message", async () => {
    replay("openai-bad-key", "openai");
    const app = desktop();
    const client = connect(createHost(app.env));
    await client.connect();
    await client.command({ type: "session.create", session: { ...newSession(), mode: "auto-edit" } });
    await client.command({ type: "session.send", id: "s1", text: "hi", ctx });
    await until(client, (v) => !v.running.s1);
    const s = client.view().sessions.s1;
    expect(s.items.filter((it) => it.kind === "error")).toEqual([expect.objectContaining({ text: expect.stringContaining("didn't accept the API key") })]);
    // The next message gets a fresh turn (here against another recording).
    replay("openrouter-reasoning", "openrouter");
    await client.command({ type: "session.send", id: "s1", text: "what is 2+2", ctx });
    await until(client, (v) => !v.running.s1);
    expect(client.view().sessions.s1.items.at(-1)).toMatchObject({ kind: "assistant", text: "4", reasoning: "Two plus two is four." });
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])("screen control is offered only to a model that sees (vision %s)", async (vision, offered) => {
    const provider = replay("openrouter-reasoning", "openrouter");
    const app = desktop({ "screen:status": { enabled: true } });
    const client = connect(createHost(app.env));
    await client.connect();
    await client.command({ type: "session.create", session: newSession() });
    await client.command({ type: "session.send", id: "s1", text: "what is 2+2", ctx: { ...ctx, modelInfo: { id: ctx.model, vision } } });
    await until(client, (v) => !v.running.s1);
    const names = (provider.requests[0].body.tools as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names).toContain("run_command");
    expect(names.includes("screen_screenshot")).toBe(offered);
    expect(names.includes("take_screenshot")).toBe(!offered);
  });
});
