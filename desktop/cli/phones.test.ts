import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";
import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost } from "@/lib/agent/host";
import type { CodeSession } from "@/lib/agent/protocol";
import { createClient, type Transport } from "@/lib/agent/sdk";
import type { ServerMessage } from "@/lib/agent/wire";
import { createChannel, joinPairing, offerFromFragment } from "@/lib/pairing/channel";
import { connectRelay } from "@/lib/pairing/relay-client";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

import { findPhone, ngtrPhones, phoneCommand, readPhones } from "./phones";

const RELAY = "https://relay.test";
const project = { id: "local:/work/site", name: "site", root: "/work/site", network: true, addedAt: 0 };
const session = (id: string, projectId = project.id): CodeSession => ({ id, projectId, title: "Fix tests", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask" });

beforeEach(() => {
  vi.stubEnv("NEURALGTR_PHONE_RELAY", "on");
  resetRateLimitsForTests();
  // The relay's address goes to the real relay routes.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(`${RELAY}/api/relay/`)) throw new Error(`unexpected fetch ${url}`);
    const room = new URL(url).pathname.split("/").pop()!;
    return (init?.method === "POST" ? POST : GET)(new Request(url, init), { params: Promise.resolve({ room }) });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** ngtr's host and phones, as ngtr.ts starts them, with a model that just answers. */
function start(dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-phones-"))) {
  const calls: string[] = [];
  const host = createHost({
    app: "ngtr",
    call: async <T,>(channel: string) => {
      calls.push(channel);
      return (channel === "code:custom" ? { skills: [], commands: [] } : channel === "code:mcp-tools" ? { servers: [] } : null) as T;
    },
    complete: async (_b, h) => h.onFinish("stop", null, []),
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false, team: false }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => {} },
    store: { loadAll: async () => [], put: async () => {}, delete: async () => {} },
  });
  const paired: string[] = [];
  const phones = ngtrPhones({ dir, host, relay: RELAY, project, sandbox: false, call: async (c) => (calls.push(c), null), models: async () => [], onPaired: (p) => paired.push(p.name) });
  return { dir, host, phones, paired, calls };
}

/** The phone page, without the page: join from the link shown in the terminal, then talk through the relay. */
async function join(link: string) {
  const offer = offerFromFragment(new URL(link).hash)!;
  const joined = await joinPairing(offer, "Pixel");
  const r = connectRelay({ origin: RELAY, room: offer.room, as: "phone", onFrame: () => {}, onOnline: () => {} });
  await vi.waitFor(() => r.post(joined.frame));
  r.close();
  return { room: offer.room, key: joined.key };
}

function connect(room: string, key: CryptoKey) {
  const handlers = new Set<(m: ServerMessage) => void>();
  let peers = 0;
  const channel = createChannel({ room, key, role: "phone", post: (f) => relay.post(f), onMessage: (t) => handlers.forEach((h) => h(JSON.parse(t) as ServerMessage)), onPeer: () => peers++ });
  const relay = connectRelay({ origin: RELAY, room, as: "phone", onFrame: (f) => void channel.receive(f), onOnline: () => void channel.open().catch(() => {}) });
  const transport: Transport = { send: (m) => void channel.send(JSON.stringify(m)), onMessage: (fn) => (handlers.add(fn), () => handlers.delete(fn)) };
  return { client: createClient(transport), peers: () => peers, close: () => relay.close() };
}

const text = (lines: { text: string }[][]) => lines.map((l) => l.map((s) => s.text).join("")).join("\n");

describe("phones paired with ngtr", () => {
  it("/phone shows a QR code and link; the phone that joins is kept privately and follows and answers ngtr's sessions", async () => {
    const n = start();
    await n.host.handle({ type: "session.create", session: session("s1") });
    const shown = text(await phoneCommand(n.phones, ""));
    const link = shown.match(/https:\/\/relay\.test\/pair#\S+/)![0];
    expect(shown).toContain("▀");
    const p = await join(link);
    await vi.waitFor(() => expect(n.paired).toEqual(["Pixel"]));
    expect(readPhones(n.dir)).toMatchObject([{ name: "Pixel", access: "steer", relay: RELAY }]);
    expect(statSync(path.join(n.dir, "phones.json")).mode & 0o777).toBe(0o600);

    const phone = connect(p.room, p.key);
    await vi.waitFor(() => expect(phone.peers()).toBe(1), { timeout: 3000 });
    const view = await phone.client.connect();
    expect(Object.keys(view.sessions)).toEqual(["s1"]);
    await phone.client.command({ type: "session.stop", id: "s1" });
    await expect(phone.client.command({ type: "session.delete", id: "s1" })).rejects.toThrow("This client can't do that.");
    phone.close();
    n.phones.stop();
  });

  it("a full device starts sessions only in ngtr's folder and makes only the remote calls", async () => {
    const n = start();
    const link = text(await phoneCommand(n.phones, "full")).match(/https:\/\/relay\.test\/pair#\S+/)![0];
    const p = await join(link);
    await vi.waitFor(() => expect(n.paired).toHaveLength(1));
    const dev = connect(p.room, p.key);
    await vi.waitFor(() => expect(dev.peers()).toBe(1), { timeout: 3000 });
    await dev.client.connect();
    await dev.client.command({ type: "session.create", session: session("s2") });
    await expect(dev.client.command({ type: "session.create", session: session("s3", "local:/etc") })).rejects.toThrow("isn't on this computer");
    await expect(dev.client.call("code:projects")).resolves.toEqual([project]);
    await expect(dev.client.call("code:terminal-input", { project: project.id, line: "ls" })).rejects.toThrow("This device can't do that.");
    await expect(dev.client.call("code:tool", { project: project.id, name: "run_command", args: { command: "ls" } })).rejects.toThrow("This device can't do that.");
    dev.close();
    n.phones.stop();
  });

  it("lists and removes pairings by name, and starts them again on the next run", async () => {
    const n = start();
    const p = await join(text(await phoneCommand(n.phones, "watch")).match(/https:\/\/relay\.test\/pair#\S+/)![0]);
    await vi.waitFor(() => expect(n.paired).toHaveLength(1));
    n.phones.stop();
    const again = start(n.dir);
    expect(text(await phoneCommand(again.phones, "list"))).toContain("Pixel · can follow");
    const phone = connect(p.room, p.key);
    await vi.waitFor(() => expect(phone.peers()).toBe(1), { timeout: 3000 });
    phone.close();
    expect(text(await phoneCommand(again.phones, "remove nobody"))).toContain("No paired device is called");
    expect(text(await phoneCommand(again.phones, "remove pixel"))).toContain("Unpaired Pixel.");
    expect(readPhones(again.dir)).toEqual([]);
    again.phones.stop();
  });

  it("refuses what it can't do", async () => {
    expect(text(await phoneCommand(null, ""))).toContain("--standalone");
    const n = start();
    expect(text(await phoneCommand(n.phones, "admin"))).toContain("/phone [watch|steer|full]");
    expect(findPhone([], "")).toBeNull();
    // A broken file, or pairings that aren't for Code, are no pairing.
    writeFileSync(path.join(n.dir, "phones.json"), "{not json");
    expect(readPhones(n.dir)).toEqual([]);
    writeFileSync(path.join(n.dir, "phones.json"), JSON.stringify([{ id: "a", name: "x", relay: RELAY, room: "r", key: "k", use: "models" }, { id: "b" }]));
    expect(readPhones(n.dir)).toEqual([]);
    n.phones.stop();
  });
});
