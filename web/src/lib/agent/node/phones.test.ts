import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";
import { createChannel, offerFromFragment } from "@/lib/pairing/channel";
import { sendJoin } from "@/lib/pairing/join";
import type { PhonePairing } from "@/lib/pairing/pairing";
import { connectRelay } from "@/lib/pairing/relay-client";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

import type { CodeSession } from "../protocol";
import { createClient, type Transport } from "../sdk";
import type { ServerMessage } from "../wire";
import { startHostProcess, type FromHost, type ToHost } from "./host-process";

const RELAY = "https://relay.test";
const subtle = globalThis.crypto.subtle;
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
    // The model: it asks to run a command.
    if (url.startsWith("http://127.0.0.1:9/")) {
      const call = { index: 0, id: "c1", type: "function", function: { name: "run_command", arguments: '{"command":"npm test"}' } };
      return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }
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
      // Its own calls, which need no more than an empty answer here.
      if (m.t === "call") {
        const value = m.channel === "code:custom" ? { skills: [], commands: [] } : m.channel === "code:hooks-turn-end" ? { feedback: null, notes: [] } : m.channel === "code:tool" ? { output: "ok", exitCode: 0 } : null;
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

/** The phone's page, without the page: join from the link (and take the computer's welcome), then talk to the host through the relay with the SDK. */
async function phone(link: string) {
  const offer = offerFromFragment(new URL(link).hash)!;
  const joined = await sendJoin(offer, "code", { relay: RELAY, name: "Test phone" });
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
    /** Every message from the computer, push replies included. */
    onMessage: (fn: (m: object) => void) => handlers.add(fn),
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
    expect(link.startsWith(`${RELAY}/pair#v=2&r=`)).toBe(true);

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

  it("a yes from a page that doesn't say it showed the whole call runs nothing", async () => {
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: RELAY, access: "full" });
    const r = await h.reply(1);
    const p = await phone(((r.ok ? r.value : {}) as { link: string }).link);
    await vi.waitFor(() => expect(h.out.some((m) => m.t === "paired")).toBe(true));
    h.send({ t: "phones", list: [(h.out.find((m) => m.t === "paired") as { pairing: PhonePairing }).pairing] });
    const dev = connectPhone(p.offer.room, p.key);
    await vi.waitFor(() => expect(dev.peers()).toBe(1), { timeout: 3000 });
    await dev.client.connect();
    await dev.client.command({ type: "session.create", session: session("s1") });
    const turn = dev.client.command({ type: "session.send", id: "s1", text: "go", ctx: { project: { id: "p", name: "proj", root: "/proj", network: true, addedAt: 0 }, model: "m", contextTokens: 32_000, sandbox: false, platform: "darwin" } });
    const waits = () => dev.client.view().running.s1?.pending;
    await vi.waitFor(() => expect(waits()).toBeTruthy(), { timeout: 3000 });

    const yes = { type: "session.answer" as const, id: "s1", ask: waits()!.ask, approval: "once" as const };
    await expect(dev.client.command(yes)).rejects.toThrow("didn't show all");
    expect(waits()).toBeTruthy();
    const ran = () => h.out.some((m) => m.t === "call" && m.channel === "code:tool");
    expect(ran()).toBe(false);
    await dev.client.command({ ...yes, whole: true });
    await vi.waitFor(() => expect(ran()).toBe(true));
    await dev.client.command({ type: "session.stop", id: "s1" });
    await turn;
    dev.close();
  });

  it("refuses a relay address that isn't https", async () => {
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: "http://relay.example", access: "steer" });
    const r = await h.reply(1);
    expect(r.ok ? null : r.error).toMatch(/https/);
  });
});

describe("notifications to a paired phone", () => {
  it("hands its key, takes only a known push service, pushes ciphertext and forgets an expired subscription", async () => {
    const pushes: Request[] = [];
    let status = 201;
    const relay = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).startsWith("https://fcm.googleapis.com/")) return relay(input, init);
      pushes.push(new Request(input, init));
      return new Response(null, { status });
    });
    const h = await startHost();
    h.send({ t: "pair", id: 1, relay: RELAY, access: "watch" });
    const r = await h.reply(1);
    const p = await phone(((r.ok ? r.value : {}) as { link: string }).link);
    await vi.waitFor(() => expect(h.out.some((m) => m.t === "paired")).toBe(true));
    const pairing = (h.out.find((m) => m.t === "paired") as { pairing: PhonePairing }).pairing;
    h.send({ t: "phones", list: [pairing] });
    const ph = connectPhone(p.offer.room, p.key);
    await vi.waitFor(() => expect(ph.peers()).toBe(1), { timeout: 3000 });

    // The phone page's side (hooks/use-phone.ts): raw requests on the channel, replies picked out by their "push" key.
    const replies: unknown[] = [];
    const ask = async (req: object) => {
      const before = replies.length;
      await ph.channel.send(JSON.stringify(req));
      await vi.waitFor(() => expect(replies.length).toBe(before + 1));
      return replies.at(-1) as Record<string, unknown>;
    };
    ph.onMessage((m) => void ("push" in m && replies.push(m)));

    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "", auth: "" };
    const ua = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    sub.p256dh = Buffer.from(await subtle.exportKey("raw", ua.publicKey)).toString("base64url");
    sub.auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

    expect(await ask({ push: "subscribe", ...sub })).toEqual({ push: "error", error: "Ask for the computer's key first." });
    const key = await ask({ push: "key" });
    expect(key.push).toBe("key");
    expect(await ask({ push: "key" })).toEqual(key); // one key per pairing
    expect((await ask({ push: "subscribe", ...sub, endpoint: "https://intranet.corp/push" })).push).toBe("error");
    expect(await ask({ push: "subscribe", ...sub })).toEqual({ push: "saved", on: true });
    const stored = h.out.findLast((m) => m.t === "phone-push") as Extract<FromHost, { t: "phone-push" }>;
    expect(stored).toMatchObject({ id: pairing.id, push: { ...sub, vapid: { publicKey: key.key } } });

    // The main process stores it and sends the list back; a changed subscription doesn't reconnect the phone.
    h.send({ t: "phones", list: [{ ...pairing, push: stored.push! }] });
    h.send({ t: "push", message: { kind: "finished", session: "s1", title: "Fix tests", body: "Finished" } });
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    const body = new Uint8Array(await pushes[0].arrayBuffer());
    expect(Buffer.from(body).includes(Buffer.from("Fix tests"))).toBe(false); // the push service sees ciphertext only
    expect(pushes[0].headers.get("authorization")).toContain(`k=${key.key}`);
    expect(ph.peers()).toBe(1);

    // The phone dropped the subscription: the push service says 410 and the computer forgets it.
    status = 410;
    h.send({ t: "push", message: { kind: "waiting", session: "s1", title: "Fix tests", body: "Waiting" } });
    await vi.waitFor(() => expect(h.out.at(-1)).toEqual({ t: "phone-push", id: pairing.id, push: null }));

    expect(await ask({ push: "off" })).toEqual({ push: "saved", on: false });
    ph.close();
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
