import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";
import { createChannel, joinPairing, offerFromFragment } from "@/lib/pairing/channel";
import type { PhonePairing } from "@/lib/pairing/pairing";
import { connectRelay } from "@/lib/pairing/relay-client";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

import type { CodeSession } from "../protocol";
import { createClient, type Transport } from "../sdk";
import type { ServerMessage } from "../wire";
import { startHostProcess, type FromHost, type ToHost } from "./host-process";

const RELAY = "https://relay.test";
const session = (id: string): CodeSession => ({
  id,
  projectId: "p",
  title: "Fix tests",
  createdAt: 0,
  updatedAt: 0,
  items: [],
  todos: [],
  mode: "ask",
});

/** fetch for the relay's address goes to the real relay routes; nothing else is expected. */
function relayFetch() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(`${RELAY}/api/relay/`)) throw new Error(`unexpected fetch ${url}`);
    const room = new URL(url).pathname.split("/").pop()!;
    const req = new Request(url, init);
    return (init?.method === "POST" ? POST : GET)(req, {
      params: Promise.resolve({ room }),
    });
  });
}

async function startHost() {
  const out: FromHost[] = [];
  let deliver: (e: { data: unknown }) => void = () => {};
  const remoteCalls: string[] = [];
  startHostProcess({
    on: (_e, fn) => void (deliver = fn),
    postMessage: (m) => {
      out.push(m);
      // The main process's side of a paired device's call (desktop/src/code/host.ts callFromRemote).
      if (m.t === "remote-call") {
        remoteCalls.push(m.channel);
        const value = m.channel === "code:projects" ? [{ id: "p", name: "proj", root: "/proj", network: true, addedAt: 0 }] : { sandbox: false, platform: "darwin" };
        queueMicrotask(() => deliver({ data: { t: "called", id: m.id, ok: true, value } }));
      }
    },
  });
  const send = (m: ToHost) => deliver({ data: m });
  send({
    t: "init",
    origin: "http://127.0.0.1:9",
    token: "secret",
    dir: await mkdtemp(path.join(os.tmpdir(), "ngtr-phones-")),
    providers: null,
    phones: [],
  });
  const reply = async (id: number) => {
    await vi.waitFor(() => expect(out.find((m) => m.t === "reply" && m.id === id)).toBeTruthy());
    return out.find((m) => m.t === "reply" && m.id === id) as Extract<FromHost, { t: "reply" }>;
  };
  return { out, send, reply, remoteCalls };
}

/** The phone's page, without the page: join from the link, then talk to the host through the relay with the SDK. */
async function phone(link: string) {
  const offer = offerFromFragment(new URL(link).hash)!;
  const joined = await joinPairing(offer, "Test phone");
  const ready = connectRelay({
    origin: RELAY,
    room: offer.room,
    as: "phone",
    onFrame: () => {},
    onOnline: () => {},
  });
  await vi.waitFor(() => ready.post(joined.frame));
  ready.close();
  return { offer, key: joined.key };
}

function connectPhone(room: string, key: CryptoKey) {
  const handlers = new Set<(m: ServerMessage) => void>();
  let peers = 0;
  const channel = createChannel({
    room,
    key,
    role: "phone",
    post: (f) => relay.post(f),
    onMessage: (t) => handlers.forEach((h) => h(JSON.parse(t) as ServerMessage)),
    onPeer: () => peers++,
  });
  const relay = connectRelay({
    origin: RELAY,
    room,
    as: "phone",
    onFrame: (f) => void channel.receive(f),
    onOnline: () => void channel.open().catch(() => {}),
  });
  const transport: Transport = {
    send: (m) => void channel.send(JSON.stringify(m)),
    onMessage: (fn) => (handlers.add(fn), () => handlers.delete(fn)),
  };
  return {
    client: createClient(transport),
    peers: () => peers,
    channel,
    close: () => relay.close(),
  };
}

beforeEach(() => {
  vi.stubEnv("NEURALGTR_PHONE_RELAY", "on");
  resetRateLimitsForTests();
  relayFetch();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("paired phones", () => {
  it("pairs through the relay, then watches sessions and may only steer, answer and stop", async () => {
    const h = await startHost();
    h.send({
      t: "command",
      id: 1,
      cmd: { type: "session.create", session: session("s1") },
    });
    await h.reply(1);

    h.send({ t: "pair", id: 2, relay: `${RELAY}/some/page`, access: "steer" });
    const r = await h.reply(2);
    const { link } = (r.ok ? r.value : {}) as { link: string };
    expect(link.startsWith(`${RELAY}/pair#v=1&r=`)).toBe(true);

    const p = await phone(link);
    await vi.waitFor(() => expect(h.out.some((m) => m.t === "paired")).toBe(true));
    const pairing = (h.out.find((m) => m.t === "paired") as { pairing: PhonePairing }).pairing;
    expect(pairing).toMatchObject({
      name: "Test phone",
      relay: RELAY,
      room: p.offer.room,
      access: "steer",
    });

    h.send({ t: "phones", list: [pairing] });
    const ph = connectPhone(p.offer.room, p.key);
    await vi.waitFor(() => expect(ph.peers()).toBe(1), { timeout: 3000 });
    const view = await ph.client.connect();
    expect(Object.values(view.sessions).map((s) => s.title)).toEqual(["Fix tests"]);

    await expect(ph.client.command({ type: "session.delete", id: "s1" })).rejects.toThrow("This client can't do that.");
    await ph.client.command({ type: "session.stop", id: "s1" }); // allowed: answered, not refused
    ph.close();

    // Watch only: the same phone can no longer stop a turn.
    h.send({ t: "phones", list: [{ ...pairing, access: "watch" }] });
    const watch = connectPhone(p.offer.room, p.key);
    await vi.waitFor(() => expect(watch.peers()).toBe(1), { timeout: 3000 });
    await watch.client.connect();
    await expect(watch.client.command({ type: "session.stop", id: "s1" })).rejects.toThrow("This client can't do that.");

    // Removed: nothing on the computer's side of the room any more.
    h.send({ t: "phones", list: [] });
    await vi.waitFor(() => expect(watch.channel.send("x")).rejects.toThrow("Your computer isn't connected"));
    watch.close();
  });

  it("a device with full access starts sessions in the computer's projects and makes only the remote calls", async () => {
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: RELAY, access: "full" });
    const r = await h.reply(1);
    const p = await phone(((r.ok ? r.value : {}) as { link: string }).link);
    await vi.waitFor(() => expect(h.out.some((m) => m.t === "paired")).toBe(true));
    const pairing = (h.out.find((m) => m.t === "paired") as { pairing: PhonePairing }).pairing;
    expect(pairing.access).toBe("full");
    h.send({ t: "phones", list: [pairing] });
    const dev = connectPhone(p.offer.room, p.key);
    await vi.waitFor(() => expect(dev.peers()).toBe(1), { timeout: 3000 });
    await dev.client.connect();

    await dev.client.command({ type: "session.create", session: { ...session("s2"), computer: true } });
    expect(dev.client.view().sessions.s2).toMatchObject({ projectId: "p", computer: false });
    await expect(dev.client.command({ type: "session.create", session: { ...session("s3"), projectId: "elsewhere" } })).rejects.toThrow("isn't on this computer");
    await expect(dev.client.call("code:projects")).resolves.toHaveLength(1);
    await expect(dev.client.call("code:terminal-input", { project: "p", line: "ls" })).rejects.toThrow("This device can't do that.");
    await expect(dev.client.call("code:tool", { project: "p", name: "run_command", args: { command: "ls" } })).rejects.toThrow("This device can't do that.");
    expect(h.remoteCalls).not.toContain("code:terminal-input");
    dev.close();
  });

  it("refuses a relay address that isn't https", async () => {
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: "http://relay.example", access: "steer" });
    const r = await h.reply(1);
    expect(r.ok ? null : r.error).toMatch(/https/);
  });
});

describe("pairing with a relay that can't take it", () => {
  it("says the relay is off instead of showing a link nobody can use", async () => {
    vi.stubEnv("NEURALGTR_PHONE_RELAY", "");
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: RELAY, access: "steer" });
    const r = await h.reply(1);
    expect(r.ok ? null : r.error).toMatch(/doesn't run the phone relay/);
  });
});
