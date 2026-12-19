import { afterEach, describe, expect, it } from "vitest";

import { memoryRelay } from "@/test/memory-relay";

import type { RunInfo } from "./cloud-machine";
import { cloudSessions, type BrokerRequest, type CloudSessions } from "./cloud-sessions";
import { decodeInvitation, encodeInvitation } from "./protocol";
import type { CloudSessionState } from "./session-machine";
import { startWorker, type Worker } from "./worker";

// Code sessions on a cloud computer as the desktop app's main process runs them
// (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): the real link, the real relay code in memory and the
// real worker, with a broker that makes the invitation the way lib/server/cloud/broker.ts does.

const ORIGIN = "https://neuralgtr.test";
const COMMIT = "c".repeat(40);
const source = { repo: "https://github.com/o/r", commit: COMMIT };

const until = async (ok: () => boolean, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

const open: { close(): void }[] = [];
afterEach(() => {
  for (const o of open.splice(0)) o.close();
});

/** A broker in memory: POST makes a run and starts its worker with the invitation, DELETE ends it. */
function setup(o: { refuse?: string; head?: string } = {}) {
  const relay = memoryRelay();
  const calls: [string, Record<string, unknown>][] = [];
  const requests: string[] = [];
  let n = 0;
  const runs = new Map<string, RunInfo>();
  const request: BrokerRequest = async (method, path, body) => {
    requests.push(`${method} ${path.split("?")[0]}`);
    if (method === "POST") {
      if (o.refuse) return { status: 429, body: { error: o.refuse } };
      const b = body as { room: string; key: string; session: string; commit: string };
      const id = `run_${String(++n).padStart(16, "0")}`;
      const run: RunInfo = { id, state: "running", createdAt: Date.now(), expiresAt: Date.now() + 60_000, chargedMicros: null, cleanedAt: null };
      runs.set(id, run);
      const invite = decodeInvitation(encodeInvitation({ v: 1, run: id, session: b.session, origin: ORIGIN, room: b.room, key: b.key, commit: b.commit, expiresAt: run.expiresAt }))!;
      const w: Worker = startWorker({
        invite,
        head: o.head ?? COMMIT,
        connect: relay.connect,
        run: async (name, args) => {
          calls.push([name, args]);
          return `${name} ok`;
        },
      });
      open.push(w);
      return { status: 200, body: { run } };
    }
    if (method === "DELETE") {
      const id = new URLSearchParams(path.split("?")[1]).get("id")!;
      return { status: 200, body: { run: { ...runs.get(id)!, state: "ended", cleanedAt: Date.now() } } };
    }
    return { status: 404, body: null };
  };
  const changes: [string, CloudSessionState | null][] = [];
  const cs: CloudSessions = cloudSessions({ origin: () => ORIGIN, request, connect: relay.connect, onChange: (s, st) => changes.push([s, st]) });
  open.push(cs);
  return { cs, calls, requests, changes };
}

const linkOf = (cs: CloudSessions, session: string) => {
  const s = cs.get(session);
  return s?.status === "live" ? s.link : s?.status;
};

describe("a Code session's cloud computer", () => {
  it("starts a run for the session and sends its tool calls to that run's worker", async () => {
    const { cs, calls } = setup();
    expect(cs.start("sess1", source)).toBe(true);
    await until(() => linkOf(cs, "sess1") === "connected");
    expect(await cs.call("sess1", "write_file", { path: "a.ts", content: "x" })).toEqual({ output: "write_file ok", cut: false });
    expect(await cs.call("sess1", "run_command", { command: "npm test" })).toEqual({ output: "run_command ok", cut: false });
    expect(calls).toEqual([
      ["write_file", { path: "a.ts", content: "x" }],
      ["run_command", { command: "npm test" }],
    ]);
  });

  it("starts one run per session: a second start, or a double click, does nothing", async () => {
    const { cs, requests } = setup();
    expect(cs.start("sess1", source)).toBe(true);
    expect(cs.start("sess1", source)).toBe(false);
    await until(() => linkOf(cs, "sess1") === "connected");
    expect(cs.start("sess1", source)).toBe(false);
    expect(requests.filter((r) => r.startsWith("POST"))).toHaveLength(1);
  });

  it.each([
    ["a session id that isn't one", "../x", source],
    ["a commit that isn't a full id", "sess1", { ...source, commit: "abc123" }],
  ])("refuses to start with %s", (_why, session, src) => {
    const { cs, requests } = setup();
    expect(cs.start(session, src)).toBe(false);
    expect(requests).toEqual([]);
  });

  it("refuses every call of a session with no cloud computer: never runs it elsewhere", async () => {
    const { cs } = setup();
    await expect(cs.call("never", "read_file", { path: "a" })).rejects.toThrow("Nothing runs on the user's computer instead");
  });

  it("refuses a tool the worker doesn't have without sending it", async () => {
    const { cs, calls } = setup();
    cs.start("sess1", source);
    await until(() => linkOf(cs, "sess1") === "connected");
    for (const name of ["run_terminal", "git_commit", "browser_open", "mcp__x__y"]) await expect(cs.call("sess1", name, {})).rejects.toThrow("doesn't run");
    expect(calls).toEqual([]);
  });

  it("another session's calls never reach this session's run", async () => {
    const { cs, calls } = setup();
    cs.start("sess1", source);
    await until(() => linkOf(cs, "sess1") === "connected");
    await expect(cs.call("sess2", "read_file", { path: "a" })).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("stops and deletes, then refuses the session's calls", async () => {
    const { cs, calls, requests } = setup();
    cs.start("sess1", source);
    await until(() => linkOf(cs, "sess1") === "connected");
    cs.stop("sess1");
    await until(() => cs.get("sess1")?.status === "ended");
    expect(cs.get("sess1")).toMatchObject({ status: "ended", why: "stopped", cleaned: true });
    expect(requests).toEqual(["POST /api/cloud/runs", "DELETE /api/cloud/runs"]);
    await expect(cs.call("sess1", "read_file", { path: "a" })).rejects.toThrow("stopped and deleted");
    expect(calls).toEqual([]);
  });

  it("says what the broker refused, and holds no run", async () => {
    const { cs } = setup({ refuse: "Your cloud computers for this month are used up." });
    cs.start("sess1", source);
    await until(() => cs.get("sess1")?.status === "ended");
    expect(cs.get("sess1")).toMatchObject({ why: "failed", error: "Your cloud computers for this month are used up.", runId: null });
    await expect(cs.call("sess1", "read_file", { path: "a" })).rejects.toThrow();
  });

  it("never connects a worker at another commit, and nothing is sent to it", async () => {
    const { cs, calls } = setup({ head: "d".repeat(40) });
    cs.start("sess1", source);
    await until(() => cs.get("sess1")?.status === "live");
    await new Promise((r) => setTimeout(r, 100));
    expect(linkOf(cs, "sess1")).toBe("waiting");
    expect(calls).toEqual([]);
  });

  it("tells the windows each change, never the link's key", async () => {
    const { cs, changes } = setup();
    cs.start("sess1", source);
    await until(() => linkOf(cs, "sess1") === "connected");
    expect(changes.map(([, s]) => (s?.status === "live" ? `live:${s.link}` : s?.status))).toEqual(["starting", "live:waiting", "live:connected"]);
    expect(JSON.stringify(changes)).not.toMatch(/desktopKey|privateKey|"key"/);
  });
});
