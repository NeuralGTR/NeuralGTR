import { afterEach, describe, expect, it, vi } from "vitest";

import { createChannel, joinPairing, startPairing } from "@/lib/pairing/channel";
import { deliver } from "@/lib/server/relay";
import { memoryRelay } from "@/test/memory-relay";

import { openCloudLink, type CloudLink, type LinkState } from "./link";
import { MAX_OUTPUT, type Invitation } from "./protocol";
import type { WorkerTool } from "./worker-tools";
import { fenceNetwork, startWorker, type Worker } from "./worker";

// The cloud computer's link end to end (docs/product/cloud-coding.md#tests): the page's side, the real relay code
// in memory, and the worker, with every refusal the design names.

const ORIGIN = "https://neuralgtr.test";
const COMMIT = "c".repeat(40);
const RUN = "run_abcdefghijklmnop";

const until = async (ok: () => boolean, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

const started: { close(): void }[] = [];
afterEach(() => {
  for (const s of started.splice(0)) s.close();
  vi.useRealTimers();
});

async function page(relay: ReturnType<typeof memoryRelay>) {
  const states: LinkState[] = [];
  const link = await openCloudLink({ origin: ORIGIN, connect: relay.connect, onState: (s) => states.push(s) });
  started.push(link);
  return { link, states, last: () => states.at(-1) ?? "waiting" };
}

const invitation = (link: CloudLink, o: Partial<Invitation> = {}): Invitation => ({
  v: 1,
  run: RUN,
  session: link.session,
  origin: ORIGIN,
  room: link.offer.room,
  key: link.offer.desktopKey,
  commit: COMMIT,
  expiresAt: Date.now() + 60_000,
  ...o,
});

function worker(relay: ReturnType<typeof memoryRelay>, invite: Invitation, run?: (n: WorkerTool, a: Record<string, unknown>) => Promise<string>, head = COMMIT) {
  const calls: [WorkerTool, Record<string, unknown>][] = [];
  const w: Worker = startWorker({
    invite,
    head,
    connect: relay.connect,
    run: async (n, a) => {
      calls.push([n, a]);
      return run ? run(n, a) : `${n} ok`;
    },
  });
  started.push(w);
  return { w, calls };
}

describe("a cloud computer's link", () => {
  it("connects the run's worker and runs an allowlisted tool", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    const { calls } = worker(relay, invitation(p.link));
    p.link.bind(RUN, COMMIT);
    await until(() => p.last() === "connected");
    expect(await p.link.call("git_status")).toEqual({ output: "git_status ok", cut: false });
    expect(await p.link.call("list_dir", { path: "src", depth: 2 })).toEqual({ output: "list_dir ok", cut: false });
    expect(calls).toEqual([
      ["git_status", {}],
      ["list_dir", { path: "src", depth: 2 }],
    ]);
  });

  it("accepts the invitation once: a second worker with a copy of it gets nothing", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    const invite = invitation(p.link);
    worker(relay, invite);
    p.link.bind(RUN, COMMIT);
    await until(() => p.last() === "connected");
    // The copy takes the worker's place on the relay (it can) and joins again with the same invitation.
    const copy = worker(relay, invite);
    await new Promise((r) => setTimeout(r, 100));
    await expect(Promise.race([p.link.call("git_status"), new Promise((r) => setTimeout(() => r("no answer"), 300))])).resolves.toBe("no answer");
    expect(copy.calls).toEqual([]);
  });

  it("refuses a join made for another offer, and one made for another room", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    const other = await startPairing();
    // Another offer's key: its proof doesn't open with this page's key.
    const w = worker(relay, invitation(p.link, { key: other.offer.desktopKey }));
    // This page's key but another room: the proof is bound to the room.
    const wrongRoom = await joinPairing({ room: other.offer.room, desktopKey: p.link.offer.desktopKey }, `cloud:${RUN}`);
    deliver(p.link.offer.room, "phone", wrongRoom.frame);
    p.link.bind(RUN, COMMIT);
    await new Promise((r) => setTimeout(r, 200));
    expect(p.last()).toBe("waiting");
    expect(w.calls).toEqual([]);
  });

  it("drops a worker whose ready names another run, session or commit", async () => {
    for (const wrong of [{ run: "run_zzzzzzzzzzzzzzzz" }, { session: "s".repeat(32) }, { commit: "d".repeat(40) }]) {
      const relay = memoryRelay();
      const p = await page(relay);
      const invite = invitation(p.link, wrong);
      worker(relay, invite, undefined, invite.commit);
      p.link.bind(RUN, COMMIT);
      await until(() => p.last() === "refused");
      await expect(p.link.call("git_status")).rejects.toThrow();
    }
  });

  it("doesn't start on a checkout at another commit", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    const { w } = worker(relay, invitation(p.link), undefined, "e".repeat(40));
    expect(await w.done).toBe("wrong-commit");
  });

  it("waits while the user's side is away, and ends at its own expiry", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    const { w } = worker(relay, invitation(p.link, { expiresAt: Date.now() + 400 }));
    p.link.bind(RUN, COMMIT);
    await until(() => p.last() === "connected");
    p.link.close();
    const end = await Promise.race([w.done, new Promise((r) => setTimeout(() => r("still running"), 150))]);
    expect(end).toBe("still running");
    expect(await w.done).toBe("expired");
  });

  it("pauses a call while the worker is away and sends it when it's back", async () => {
    const relay = memoryRelay();
    const p = await page(relay);
    worker(relay, invitation(p.link));
    p.link.bind(RUN, COMMIT);
    await until(() => p.last() === "connected");
    relay.drop(p.link.offer.room, "phone");
    const answer = p.link.call("git_status");
    await until(() => p.last() === "away");
    relay.back(p.link.offer.room, "phone");
    expect(await answer).toEqual({ output: "git_status ok", cut: false });
    expect(p.last()).toBe("connected");
  }, 10_000);
});

/** A user's side written by hand, to send what the real one never would. */
async function rawPage(relay: ReturnType<typeof memoryRelay>, run?: (n: WorkerTool, a: Record<string, unknown>) => Promise<string>) {
  const pairing = await startPairing();
  const got: Record<string, unknown>[] = [];
  let ready = false;
  const session = "session_abcdefghijk";
  let channel: ReturnType<typeof createChannel> | null = null;
  const link = relay.connect({
    origin: ORIGIN,
    room: pairing.offer.room,
    as: "desktop",
    onOnline: () => {},
    onFrame: async (f) => {
      if (channel) return void channel.receive(f);
      const a = await pairing.accept(f);
      if (!a) return;
      await link.post(a.welcome);
      channel = createChannel({
        room: pairing.offer.room,
        key: a.key,
        role: "desktop",
        post: (x) => link.post(x),
        onMessage: (t) => {
          const m = JSON.parse(t) as Record<string, unknown>;
          if (m.t === "ready") ready = true;
          else got.push(m);
        },
      });
      await channel.open();
    },
  });
  started.push(link);
  const invite: Invitation = { v: 1, run: RUN, session, origin: ORIGIN, room: pairing.offer.room, key: pairing.offer.desktopKey, commit: COMMIT, expiresAt: Date.now() + 60_000 };
  const w = worker(relay, invite, run);
  await until(() => ready);
  const send = async (m: Record<string, unknown>) => {
    const before = got.length;
    await channel!.send(JSON.stringify({ t: "tool", session, args: {}, ...m }));
    await until(() => got.length > before);
    return got.at(-1)!;
  };
  return { send, calls: w.calls };
}

describe("the worker's refusals", () => {
  it("refuses a request for another session", async () => {
    const r = await rawPage(memoryRelay());
    expect(await r.send({ id: 1, name: "git_status", session: "another_session_id" })).toMatchObject({ ok: false, error: expect.stringContaining("another session") });
    expect(r.calls).toEqual([]);
  });

  it("refuses every tool off the allowlist", async () => {
    const r = await rawPage(memoryRelay());
    let id = 0;
    // Commits, pushes and branches, this computer's tools, the browsers, MCP and the loop's own are never the worker's.
    for (const name of ["git_commit", "git_branch", "web_search", "run_terminal", "read_computer_file", "browser_open", "user_browser_read", "mcp__x__y", "task", "skill", "write_media"])
      expect(await r.send({ id: ++id, name })).toMatchObject({ ok: false, error: expect.stringContaining("doesn't run") });
    expect(r.calls).toEqual([]);
  });

  it("runs edits and commands with their arguments, and nothing more", async () => {
    const r = await rawPage(memoryRelay());
    let id = 0;
    const ok: [string, Record<string, unknown>][] = [
      ["write_file", { path: "src/new.ts", content: "x" }],
      ["edit_file", { path: "a.ts", old_string: "a", new_string: "b", replace_all: true }],
      ["multi_edit", { path: "a.ts", edits: [{ old_string: "a", new_string: "b" }] }],
      ["apply_patch", { patch: "*** Begin Patch" }],
      ["move_file", { from: "a.ts", to: "b.ts" }],
      ["delete_file", { path: "b.ts" }],
      ["run_command", { command: "npm test", timeout_ms: 60_000 }],
      ["read_files", { files: [{ path: "a.ts", offset: 1, limit: 20 }] }],
      ["grep", { pattern: "foo", path: "src", ignore_case: true }],
      ["git_diff", { staged: true }],
    ];
    for (const [name, args] of ok) expect(await r.send({ id: ++id, name, args })).toMatchObject({ ok: true });
    expect(r.calls).toEqual(ok);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a key the tool doesn't take", { path: "a.ts", content: "x", mode: "0777" }],
    ["a missing content", { path: "a.ts" }],
    ["content that isn't text", { path: "a.ts", content: 5 }],
    ["content over the cap", { path: "a.ts", content: "x".repeat(1_000_001) }],
    ["an absolute path", { path: "/root/.ssh/authorized_keys", content: "x" }],
    ["a path out of the checkout", { path: "../../etc/cron.d/x", content: "x" }],
  ])("refuses write_file with %s", async (_why, args) => {
    const r = await rawPage(memoryRelay());
    expect(await r.send({ id: 1, name: "write_file", args })).toMatchObject({ ok: false, error: expect.stringContaining("arguments") });
    expect(r.calls).toEqual([]);
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["move_file out of the checkout", "move_file", { from: "a.ts", to: "../a.ts" }],
    ["read_files with a path out of it", "read_files", { files: [{ path: "/etc/passwd" }] }],
    ["read_files with an extra key", "read_files", { files: [{ path: "a.ts", follow: true }] }],
    ["read_files with no files", "read_files", { files: [] }],
    ["multi_edit with an edit that isn't one", "multi_edit", { path: "a.ts", edits: [{ old_string: "a" }] }],
    ["run_command without a command", "run_command", { timeout_ms: 5 }],
    ["run_command with a negative timeout", "run_command", { command: "ls", timeout_ms: -1 }],
    ["grep with a NUL in its pattern", "grep", { pattern: "a\0b" }],
  ])("refuses %s", async (_why, name, args) => {
    const r = await rawPage(memoryRelay());
    expect(await r.send({ id: 1, name, args })).toMatchObject({ ok: false, error: expect.stringContaining("arguments") });
    expect(r.calls).toEqual([]);
  });

  it("refuses a repeated or older request id", async () => {
    const r = await rawPage(memoryRelay());
    expect(await r.send({ id: 5, name: "git_status" })).toMatchObject({ ok: true });
    expect(await r.send({ id: 5, name: "git_status" })).toMatchObject({ ok: false, error: expect.stringContaining("already answered") });
    expect(await r.send({ id: 3, name: "git_status" })).toMatchObject({ ok: false });
    expect(r.calls).toHaveLength(1);
  });

  it("refuses paths outside the checkout and depths out of range", async () => {
    const r = await rawPage(memoryRelay());
    let id = 0;
    for (const args of [{ path: "/etc/passwd" }, { path: "../secret" }, { path: "a/../../b" }, { path: "C:\\x" }, { path: "" }])
      expect(await r.send({ id: ++id, name: "read_file", args })).toMatchObject({ ok: false, error: expect.stringContaining("arguments") });
    for (const depth of [0, 6, 1.5, "deep"]) expect(await r.send({ id: ++id, name: "list_dir", args: { depth } })).toMatchObject({ ok: false });
    expect(r.calls).toEqual([]);
  });

  it("cuts output at the cap before sending it", async () => {
    const r = await rawPage(memoryRelay(), async () => "é".repeat(MAX_OUTPUT));
    const m = await r.send({ id: 1, name: "read_file", args: { path: "big.txt" } });
    expect(m).toMatchObject({ ok: true, cut: true });
    expect(new TextEncoder().encode(m.output as string).length).toBeLessThanOrEqual(MAX_OUTPUT);
  });
});

describe("the worker's network fence", () => {
  const room = "abcdefghijklmnopqrstuv";
  const base = vi.fn<typeof fetch>(async () => new Response("ok"));
  const fenced = fenceNetwork(ORIGIN, room, base as unknown as typeof fetch);

  it("can't reach the chat route, any model route, another room or another host", async () => {
    for (const url of [
      `${ORIGIN}/api/chat`,
      `${ORIGIN}/api/hosted/v1/chat/completions`,
      `${ORIGIN}/api/models`,
      `${ORIGIN}/api/relay/${room}?as=desktop`,
      `${ORIGIN}/api/relay/zyxwvutsrqponmlkjihgfe?as=phone`,
      `https://provider.example/api/relay/${room}?as=phone`,
      `http://169.254.169.254/latest/meta-data`,
    ])
      await expect(fenced(url)).rejects.toThrow("only reach its relay room");
    expect(base).not.toHaveBeenCalled();
  });

  it("reaches its own room without credentials", async () => {
    await fenced(`${ORIGIN}/api/relay/${room}?as=phone`, { headers: { Authorization: "Bearer x", Cookie: "ngtr_session=y" } });
    const init = base.mock.calls[0][1]!;
    expect(init.credentials).toBe("omit");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(new Headers(init.headers).has("cookie")).toBe(false);
  });
});
