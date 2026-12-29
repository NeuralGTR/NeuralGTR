import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, expect, it } from "vitest";
import { WebSocketServer } from "ws";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost, type HostEnv } from "@/lib/agent/host";
import { runScriptInHost } from "@/lib/agent/node/script-engine";
import { parseClientMessage, serveHost } from "@/lib/agent/wire";
import { SERVE_SOCKET, SERVE_SUBPROTOCOL, tokenFrom } from "@/lib/pairing/serve-protocol";

import { connect, PROTOCOL, type CodeProject, type ModelInfo, type Ngtr } from "./index";

/**
 * The SDK against the real agent host over a real socket. The server around it is a small stand-in: `ngtr serve`
 * itself, its key, codes and address checks, is tested with this same connection in desktop/cli/serve.test.ts.
 */
const KEY = "test-key";
const project: CodeProject = { id: "p1", name: "site", root: "/site", network: true, addedAt: 0 };
const model: ModelInfo = { id: "m1", context_length: 64_000 };
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

/** What the model says, one entry per step: words, a command to run, or a script of calls. */
type Step = { say: string } | { run: string } | { script: string };

async function start(steps: Step[], gate?: Promise<void>) {
  const ran: unknown[] = [];
  const env: HostEnv = {
    call: async <T>(channel: string, arg?: unknown) => {
      if (channel === "code:tool") return ran.push(arg), { output: "12 passed", exitCode: 0 } as T;
      const answers: Record<string, unknown> = { "code:projects": [project], "code:models": [model], "code:info": { sandbox: false, platform: "linux" }, "code:custom": { skills: [], commands: [] }, "code:mcp-tools": { servers: [] }, "code:hooks-turn-end": { feedback: null, notes: [] }, "code:background-ended": [], "code:nested-instructions": [] };
      return (answers[channel] ?? null) as T;
    },
    complete: async (_body, h) => {
      await gate;
      const step = steps.shift() ?? { say: "Nothing left." };
      if ("say" in step) {
        h.onDelta(step.say);
        return h.onFinish("stop", null, []);
      }
      const [name, args] = "run" in step ? ["run_command", { command: step.run }] : ["run_script", { script: step.script }];
      h.onFinish(null, null, [{ id: `c${steps.length}`, name, arguments: JSON.stringify(args) }]);
    },
    runScript: runScriptInHost,
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false, checkpoints: false }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => undefined },
    store: { loadAll: async () => [], put: async () => {}, delete: async () => {} },
  };
  const host = createHost(env);
  await host.load();
  const http = createServer((_req, res) => res.writeHead(401).end());
  const wss = new WebSocketServer({ noServer: true, handleProtocols: () => SERVE_SUBPROTOCOL });
  http.on("upgrade", (req, socket, head) => {
    if (req.url !== SERVE_SOCKET || tokenFrom(req.headers["sec-websocket-protocol"]) !== KEY) return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ t: "hello", protocol: PROTOCOL, instance: "one" }));
      const c = serveHost(host, (m) => m.t !== "hello" && ws.send(JSON.stringify(m)), { call: env.call });
      ws.on("message", (raw) => {
        const m = parseClientMessage(JSON.parse(String(raw)));
        if (m) c.receive(m);
      });
      ws.on("close", () => c.close());
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise((r) => (wss.clients.forEach((c) => c.terminate()), http.closeAllConnections(), http.close(r))));
  const address = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const open = async (): Promise<Ngtr> => {
    const n = await connect({ address, key: KEY });
    cleanup.push(() => n.close());
    return n;
  };
  return { address, open, ran, drop: () => wss.clients.forEach((c) => c.terminate()) };
}

const begin = async (n: Ngtr) => n.start({ project: (await n.projects())[0], model: (await n.models())[0] });

it("sends a task, answers its question and returns what the turn did", async () => {
  const s = await start([{ run: "npm test" }, { say: "All tests pass." }, { say: "You're welcome." }]);
  const n = await s.open();
  const session = await begin(n);
  const asked: string[] = [];
  const turn = await session.send("Run the tests", { onQuestion: (q) => (asked.push(String(q.args.command)), "once") });
  expect(turn).toMatchObject({ text: "All tests pass.", error: null });
  expect(asked).toEqual(["npm test"]);
  expect(turn.items.find((it) => it.kind === "tool")).toMatchObject({ status: "done", output: expect.stringContaining("12 passed") });
  expect(s.ran).toHaveLength(1);
  // Going on with it from the kept session, as another program would.
  const again = await (await s.open()).open(session.id);
  expect((await again.send("Thanks")).text).toBe("You're welcome.");
  expect(n.sessions().map((x) => x.id)).toEqual([session.id]);
});

it("runs nothing when the answer is no, or when answering fails", async () => {
  const s = await start([{ run: "rm -rf build" }, { run: "rm -rf dist" }, { say: "I left them." }]);
  const session = await begin(await s.open());
  let n = 0;
  const turn = await session.send("Clean up", {
    onQuestion: () => {
      if (n++ === 0) return "deny";
      throw new Error("a bug in the program");
    },
  });
  expect(turn.items.flatMap((it) => (it.kind === "tool" ? [it.status] : []))).toEqual(["denied", "denied"]);
  expect(s.ran).toEqual([]);
});

it("asks about each call inside a script, not the script", async () => {
  const s = await start([{ script: "await tools.run_command({ command: 'npm test' }); await tools.run_command({ command: ['rm', '-rf', 'dist'].join(' ') });" }, { say: "Tested." }]);
  const session = await begin(await s.open());
  const asked: unknown[] = [];
  await session.send("Clean up", { onQuestion: (q) => (asked.push(q.args.command), q.args.command === "npm test" ? "once" : "deny") });
  expect(asked).toEqual(["npm test", "rm -rf dist"]);
  expect(s.ran).toHaveLength(1);
});

it("waits out a dropped connection: the turn goes on in the server", async () => {
  let go = () => {};
  const s = await start([{ say: "Finished anyway." }], new Promise<void>((r) => (go = r)));
  const session = await begin(await s.open());
  const turn = session.send("Take your time");
  await new Promise((r) => setTimeout(r, 50));
  await expect(session.send("Another")).rejects.toThrow("A turn is running");
  s.drop();
  go();
  expect((await turn).text).toBe("Finished anyway.");
});

it("says why it can't connect", async () => {
  const s = await start([]);
  await expect(connect({ address: s.address, key: "wrong" })).rejects.toThrow("doesn't know this key");
  await expect(connect({ address: "http://127.0.0.1:1", key: KEY, timeoutMs: 300 })).rejects.toThrow("No answer from");
  await expect((await s.open()).open("nope")).rejects.toThrow("no such session");
});
