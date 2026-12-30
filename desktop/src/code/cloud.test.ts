import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type { RunInfo } from "@/lib/cloud/cloud-machine";
import { decodeInvitation, encodeInvitation } from "@/lib/cloud/protocol";
import { startWorker, type Worker } from "@/lib/cloud/worker";

// A session on a cloud computer from the main process on (docs/product/cloud-coding.md#sessions-on-the-cloud-computer), signed in
// with a made-up account: its server's runs are kept here, and the worker is the real one, over the real relay code in memory.

const made = vi.hoisted(() => ({
  sent: [] as { channel: string; data: { session: string; state: { status: string } | null } }[],
  request: null as unknown as (method: string, path: string, body?: unknown) => Promise<{ status: number; body: unknown }>,
}));
const ORIGIN = "https://neuralgtr.test";
vi.mock("../app-host/system", () => ({
  BrowserWindow: {
    getAllWindows: () => [{ webContents: { getURL: () => "http://127.0.0.1:3000/app", send: (channel: string, data: never) => made.sent.push({ channel, data }) } }],
  },
}));
vi.mock("../policy.js", () => ({ isAppUrl: () => true }));
vi.mock("../account.js", () => ({ signedInService: () => ORIGIN, accountJson: (...a: [string, string, unknown?]) => made.request(...a) }));
vi.mock("@/lib/pairing/relay-client", async (real) => {
  const { memoryRelay } = await import("@/test/memory-relay");
  const relay = memoryRelay();
  return { ...(await real<object>()), connectRelay: relay.connect };
});

const { cloudStart, cloudStatus, cloudStop, cloudTool } = await import("./cloud");
const { connectRelay } = await import("@/lib/pairing/relay-client");

const COMMIT = "c".repeat(40);
const runs = new Map<string, RunInfo>();
const ran: [string, Record<string, unknown>][] = [];
const workers: Worker[] = [];
const run = (n: number): RunInfo => ({ id: `run_${String(n).padStart(16, "0")}`, state: "running", createdAt: Date.now(), expiresAt: Date.now() + 60_000, chargedMicros: null, cleanedAt: null });

beforeAll(() => {
  vi.stubEnv("NEURALGTR_CLOUD_SESSIONS", "on");
  // One that another computer of the user's started.
  runs.set(run(1).id, run(1));
  made.request = async (method, path, body) => {
    if (method === "GET") return { status: 200, body: { provider: { label: "Modal" }, relay: true, minutes: 30, runs: [...runs.values()] } };
    if (method === "DELETE") {
      const id = new URLSearchParams(path.split("?")[1]).get("id")!;
      if (!runs.has(id)) return { status: 404, body: { error: "No such run." } };
      runs.set(id, { ...runs.get(id)!, state: "ended", cleanedAt: Date.now() });
      return { status: 200, body: { run: runs.get(id) } };
    }
    const b = body as { room: string; key: string; session: string; commit: string };
    const now = run(runs.size + 1);
    runs.set(now.id, now);
    const invite = decodeInvitation(encodeInvitation({ v: 1, run: now.id, session: b.session, origin: ORIGIN, room: b.room, key: b.key, commit: b.commit, expiresAt: now.expiresAt }))!;
    workers.push(startWorker({ invite, head: COMMIT, connect: connectRelay, run: async (name, args) => (ran.push([name, args]), name === "run_command" ? "x".repeat(100_000) : "the file") }));
    return { status: 200, body: { run: now } };
  };
});
afterAll(() => {
  for (const w of workers) w.close();
  vi.unstubAllEnvs();
});

/** The second that is usual isn't always enough on a busy computer. */
const soon = { timeout: 15_000, interval: 50 };

it("starts one, runs the session's tools there, shows how it is, and stops and deletes it", async () => {
  const status = async () => (await cloudStatus()) as { offered: boolean; provider: string; sessions: Record<string, { status: string }>; open: RunInfo[] };
  expect(await status()).toMatchObject({ offered: true, provider: "Modal", relay: true, minutes: 30, sessions: {}, open: [{ id: run(1).id }] });

  cloudStart({ session: "s1", repo: "https://github.com/o/r", commit: COMMIT });
  expect(() => cloudStart({ session: "s1", repo: "https://github.com/o/r", commit: COMMIT })).toThrow("already has a cloud computer");
  await vi.waitFor(async () => expect(await cloudTool({ session: "s1", name: "read_file", args: { path: "a.ts" } })).toEqual({ output: "the file" }), soon);
  const long = await cloudTool({ session: "s1", name: "run_command", args: { command: "npm test" } });
  expect(long.output).toMatch(/x\n\[cut at 64 KB on the cloud computer\]$/);
  expect(ran.at(-1)).toEqual(["run_command", { command: "npm test" }]);
  await expect(cloudTool({ session: "s2", name: "read_file", args: { path: "a.ts" } })).rejects.toThrow("Nothing runs on the user's computer instead");

  // Its own is the session's; only the other one is listed as still open.
  expect(await status()).toMatchObject({ sessions: { s1: { status: "live" } }, open: [{ id: run(1).id }] });
  expect(made.sent.at(-1)).toMatchObject({ channel: "code:cloud-changed", data: { session: "s1", state: { status: "live" } } });

  await cloudStop({ session: "s1" });
  await vi.waitFor(() => expect(made.sent.at(-1)?.data.state?.status).toBe("ended"), soon);
  expect(runs.get(run(2).id)?.cleanedAt).not.toBeNull();
  await expect(cloudTool({ session: "s1", name: "read_file", args: { path: "a.ts" } })).rejects.toThrow();

  expect(await cloudStop({ run: run(1).id })).toMatchObject({ state: "ended" });
  expect((await status()).open).toEqual([]);
  await expect(cloudStop({ run: run(9).id })).rejects.toThrow("No such run.");
  await expect(cloudStop({ run: "../accounts" })).rejects.toThrow("No such cloud computer.");
}, 40_000);
