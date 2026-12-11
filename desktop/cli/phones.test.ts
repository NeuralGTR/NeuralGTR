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

import { accountJoin, findPhone, ngtrPhones, phoneCommand, readPhones } from "./phones";
import type { Access, PhonePairing } from "@/lib/pairing/pairing";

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
function start(dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-phones-")), account?: Parameters<typeof ngtrPhones>[0]["account"]) {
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
  const phones = ngtrPhones({ dir, host, relay: RELAY, project, sandbox: false, call: async (c) => (calls.push(c), null), models: async () => [], onPaired: (p) => paired.push(p.name), account });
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

  describe("through the account", () => {
    /** The account's service as ngtr calls it: the computers it lists, each request kept. */
    function service() {
      const requests: { method: string; path: string; body: Record<string, string> | null }[] = [];
      const call = async (p: string, init?: RequestInit) => {
        requests.push({ method: init?.method ?? "GET", path: p, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, string>) : null });
        return new Response("{}", { status: 200 });
      };
      const listed = () => requests.filter((r) => r.method === "PUT").map((r) => r.body!);
      return { requests, call, listed };
    }
    const computer = { id: "ngtr-computer-1", name: "studio", platform: "darwin" };

    /** A browser signed in to the account: joins with the offer it read from the list, as /pair does. */
    async function browserJoins(offer: Record<string, string>, name = "Firefox on laptop") {
      const joined = await joinPairing({ room: offer.room, desktopKey: offer.key }, name);
      const r = connectRelay({ origin: RELAY, room: offer.room, as: "phone", onFrame: () => {}, onOnline: () => {} });
      await vi.waitFor(() => r.post(joined.frame));
      r.close();
      return joined;
    }

    it("lists ngtr with an offer; a browser that joins gets in only with the terminal's answer, and the offer is used up", async () => {
      const svc = service();
      const asked: { name: string; code: string }[] = [];
      let answer: Access | null = null;
      const n = start(undefined, { computer, call: svc.call, ask: async (name, code) => (asked.push({ name, code }), answer) });
      await vi.waitFor(() => expect(svc.listed()).toHaveLength(1), { timeout: 3000 });
      const first = svc.listed()[0];
      expect(first).toMatchObject({ id: computer.id, name: "studio", platform: "darwin", models: false });

      // Turned down: nothing is paired, and a fresh offer replaces the one the browser had.
      const denied = await browserJoins(first);
      await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: 3000 });
      expect(asked[0]).toEqual({ name: "Firefox on laptop", code: denied.code });
      await vi.waitFor(() => expect(svc.listed().length).toBeGreaterThan(1), { timeout: 3000 });
      expect(n.paired).toEqual([]);
      const second = svc.listed().at(-1)!;
      expect(second.room).not.toBe(first.room);

      // Allowed: paired with the access chosen, marked as made through the account.
      answer = "full";
      await browserJoins(second, "Chrome on desk");
      await vi.waitFor(() => expect(n.paired).toEqual(["Chrome on desk"]), { timeout: 3000 });
      expect(readPhones(n.dir)).toMatchObject([{ name: "Chrome on desk", access: "full", via: "account" }]);

      // Ending takes ngtr off the list.
      await n.phones.unlist();
      expect(svc.requests.at(-1)).toMatchObject({ method: "DELETE", path: `/api/account/computers?id=${computer.id}` });
      n.phones.stop();
    });

    const pairing = (i: number, via?: "account"): PhonePairing => ({ id: `p${i}`, name: `d${i}`, relay: RELAY, room: "r".repeat(22), key: "k", createdAt: i, access: "steer", ...(via ? { via } : {}) });
    it.each([
      ["a browser asking for local models", [], { name: "x", code: "123 456", use: "models" }, null],
      ["a full list of scanned pairings", Array.from({ length: 10 }, (_, i) => pairing(i)), { name: "x", code: "123 456", use: "code" }, null],
      ["a full list with one made through the account", [...Array.from({ length: 9 }, (_, i) => pairing(i)), pairing(9, "account")], { name: "x", code: "123 456", use: "code" }, { name: "x", code: "123 456" }],
      ["escape sequences and bidi overrides in the name", [], { name: "\u001b[2J\u202eevil\u0007", code: "123 456", use: "code" }, { name: "[2Jevil", code: "123 456" }],
      ["a name that is only control characters", [], { name: "\u001b\u0000", code: "123 456", use: "code" }, { name: "Browser", code: "123 456" }],
    ])("asks or turns down: %s", (_, list, j, expected) => {
      expect(accountJoin(list, j)).toEqual(expected);
    });
  });
});
