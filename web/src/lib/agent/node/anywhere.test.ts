/**
 * Local Anywhere end to end (docs/product/local-anywhere.md): a browser paired for a computer's models, through the real
 * relay routes, channel, agent host and browser link. Only the bundled server's own answers are stood in for.
 */

import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";
import { localConnectionId } from "@/lib/models/local-label";
import { encodeDeviceConnections, externalModelId } from "@/lib/models/providers";
import { anywhereId } from "@/lib/models/anywhere";
import { anywhereRequest, joinComputer, readLink, setAnywhereReach } from "@/lib/pairing/anywhere-client";
import { anywhereLink, ComputerAway } from "@/lib/pairing/anywhere-link";
import { keptComputers, setComputerStore, type KeptComputer } from "@/lib/pairing/anywhere-store";
import { createChannel, joinPairing, startPairing, exportKey } from "@/lib/pairing/channel";
import type { PhonePairing } from "@/lib/pairing/pairing";
import { connectRelay } from "@/lib/pairing/relay-client";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

import { startHostProcess, type FromHost, type ToHost } from "./host-process";

const RELAY = "https://relay.test";
const APP = "http://127.0.0.1:9";
const MODEL = "qwen-4b";
const ID = externalModelId(localConnectionId(MODEL), MODEL);
const providers = encodeDeviceConnections([
  { id: localConnectionId(MODEL), kind: "custom", label: "This Mac: Qwen", baseUrl: "http://127.0.0.1:5000/v1", key: "k", models: [MODEL] },
  { id: "openai1", kind: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", key: "sk-secret", models: ["gpt-x"] },
]);

/** What reached the computer's own server, and the reply it is writing. */
let asked: { method: string; path: string; body: Record<string, unknown> | null }[];
let reply: ReadableStreamDefaultController<Uint8Array> | null;
let aborted: number;
const write = (text: string) => reply!.enqueue(new TextEncoder().encode(text));

beforeEach(() => {
  asked = [];
  reply = null;
  aborted = 0;
  vi.stubEnv("NEURALGTR_PHONE_RELAY", "on");
  resetRateLimitsForTests();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${RELAY}/api/relay/`)) return (init?.method === "POST" ? POST : GET)(new Request(url, init), { params: Promise.resolve({ room: new URL(url).pathname.split("/").pop()! }) });
    if (!url.startsWith(APP)) throw new Error(`unexpected fetch ${url}`);
    const at = url.slice(APP.length);
    if (at === "/api/models") return Response.json({ data: [{ id: ID, context_length: 8192, vision: true, provider: { id: localConnectionId(MODEL), kind: "custom", label: "This Mac: Qwen" } }, { id: "ext:openai1:gpt-x", provider: { id: "openai1", kind: "openai", label: "OpenAI" } }, { id: "hosted" }] });
    asked.push({ method: init?.method ?? "GET", path: at, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
    if (at === "/api/title") return Response.json({ title: "Hello" });
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          reply = c;
          init?.signal?.addEventListener("abort", () => (aborted++, c.error(new DOMException("aborted", "AbortError"))));
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function computer(guest?: PhonePairing["guest"]) {
  const out: FromHost[] = [];
  let deliver: (e: { data: unknown }) => void = () => {};
  startHostProcess({ on: (_e, fn) => void (deliver = fn), postMessage: (m) => void out.push(m) });
  const send = (m: ToHost) => deliver({ data: m });
  send({ t: "init", origin: APP, token: "secret", dir: await mkdtemp(path.join(os.tmpdir(), "ngtr-anywhere-")), providers, phones: [], computer: { name: "Studio Mac", platform: "darwin" } });
  // A pairing as the main process stores it, without scanning one (phones.test.ts covers that).
  const p = await startPairing();
  const j = await joinPairing(p.offer, "Safari on iOS", "models");
  const a = (await p.accept(j.frame))!;
  const pairing: PhonePairing = { id: "p1", name: a.name, relay: RELAY, room: p.offer.room, key: await exportKey(a.key), createdAt: 1, access: "watch", use: a.use, ...(guest ? { guest } : {}) };
  send({ t: "phones", list: [pairing] });
  const working = () => (out.findLast((m) => m.t === "anywhere") as { working: number } | undefined)?.working ?? 0;
  return { out, send, pairing, working, room: p.offer.room, key: (await j.finish(a.welcome))! };
}
const chat = (o: Record<string, unknown> = {}) => ({ model: MODEL, messages: [{ role: "user", content: "hi" }], stream: true, ...o });

describe("a browser paired for local models", () => {
  it("gets the local models only, then a streamed reply from one of them", async () => {
    const c = await computer();
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    const offer = await (await link.request("GET", "/models")).json();
    expect(offer).toEqual({ name: "Studio Mac", platform: "darwin", models: [{ id: MODEL, context_length: 8192, vision: true }] });

    const res = await link.request("POST", "/api/chat", chat({ provider_options: { model: "/etc/passwd" } }));
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(asked[0]).toEqual({ method: "POST", path: "/api/chat", body: { model: ID, messages: [{ role: "user", content: "hi" }], stream: true } });
    expect(c.working()).toBe(1);
    const text = res.text();
    write("data: 你好");
    await new Promise((r) => setTimeout(r, 250));
    write(" world\n\n");
    reply!.close();
    expect(await text).toBe("data: 你好 world\n\n");
    await vi.waitFor(() => expect(c.working()).toBe(0));
    link.close();
  });

  it.each([
    ["another provider's model", "POST", "/api/chat", chat({ model: "gpt-x" }), 404],
    ["a model by its full id", "POST", "/api/chat", chat({ model: "ext:openai1:gpt-x" }), 404],
    ["a hosted model", "POST", "/api/title", { model: "hosted", user: "a", reply: "b" }, 404],
    ["a picture by address", "POST", "/api/chat", chat({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "http://192.168.1.1/" } }] }] }), 400],
    ["someone else's reply", "GET", "/api/chat/replies/0123456789abcdef0123", undefined, 404],
    ["the connections", "GET", "/api/providers", undefined, 403],
    ["a path climbing out", "POST", "/api/title/../providers", { model: MODEL }, 403],
    ["a full address", "GET", "https://evil.test/", undefined, 403],
  ] as const)("is refused %s, and nothing reaches the app's server", async (_n, method, at, body, status) => {
    const c = await computer();
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    expect((await link.request(method, at, body)).status).toBe(status);
    expect(asked).toEqual([]);
    link.close();
  });

  it("can't reach Code: agent commands get no answer and change nothing", async () => {
    const c = await computer();
    const got: string[] = [];
    const ch = createChannel({ room: c.room, key: c.key, role: "phone", post: (f) => relay.post(f), onMessage: (t) => got.push(t) });
    const relay = connectRelay({ origin: RELAY, room: c.room, as: "phone", onFrame: (f) => void ch.receive(f), onOnline: () => void ch.open().catch(() => {}) });
    await vi.waitFor(() => expect(ch.peered()).toBe(true), { timeout: 3000 });
    for (const m of [{ t: "connect", id: 1 }, { t: "command", id: 2, cmd: { type: "session.stop", id: "x" } }, { t: "call", id: 3, channel: "code:projects" }, { push: "key" }]) await ch.send(JSON.stringify(m));
    await ch.send(JSON.stringify({ t: "req", id: 9, method: "GET", path: "/models" }));
    await vi.waitFor(() => expect(got.join("")).toContain("Studio Mac"));
    expect(got.flatMap((t) => JSON.parse(t) as { id: number }[]).every((a) => a.id === 9)).toBe(true);
    expect(c.out.some((m) => m.t === "remote-call" || m.t === "phone-push")).toBe(false);
    relay.close();
  });

  it("a background reply runs on when the browser leaves, and can be read again; another request stops", async () => {
    const c = await computer();
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    const id = "0123456789abcdef0123";
    const res = await link.request("POST", "/api/chat", chat({ reply_id: id }));
    const read = res.text();
    link.close();
    await expect(read).rejects.toBeInstanceOf(TypeError);
    expect(aborted).toBe(0);
    expect(c.working()).toBe(1);

    const again = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    await again.request("GET", `/api/chat/replies/${id}?from=3`);
    expect(asked.at(-1)).toMatchObject({ method: "GET", path: `/api/chat/replies/${id}?from=3` });
    // Not a background reply: the browser's stop ends it on the computer.
    const stop = new AbortController();
    const plain = await again.request("POST", "/api/chat", chat(), stop.signal);
    stop.abort();
    await expect(plain.text()).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(aborted).toBe(1));
    again.close();
  });

  it("is cut off when the computer stops sharing, and says it is away", async () => {
    const c = await computer();
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    await link.request("GET", "/models");
    c.send({ t: "phones", list: [] });
    // Away for a moment: the request waits for it.
    const soon = link.request("GET", "/models");
    await new Promise((r) => setTimeout(r, 200));
    expect(link.state()).toBe("connecting");
    c.send({ t: "phones", list: [c.pairing] });
    expect((await soon).status).toBe(200);
    // Gone for good: the person is told, not left with a connection that keeps dropping.
    c.send({ t: "phones", list: [] });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const gone = expect(link.request("GET", "/models")).rejects.toBeInstanceOf(ComputerAway);
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(link.state()).toBe("connecting"));
    await vi.advanceTimersByTimeAsync(12_000);
    await gone;
    vi.useRealTimers();
    expect(asked).toEqual([]);
    link.close();
  });
});

// docs/product/local-anywhere.md#sharing-with-other-people: another person's browser, let in by an invite, gets the
// models within the owner's terms; the computer counts and refuses, the guest's page can't skip it.
describe("a guest of the computer's owner", () => {
  it("is told its terms, uses its requests for the day, then is refused without reaching the model", async () => {
    const c = await computer({ label: "Sam", perDay: 2 });
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    expect(await (await link.request("GET", "/models")).json()).toMatchObject({ guest: { perDay: 2, left: 2 } });
    for (let i = 0; i < 2; i++) {
      const res = await link.request("POST", "/api/title", { model: MODEL, user: "a", reply: "b" });
      expect(res.status).toBe(200);
    }
    const refused = await link.request("POST", "/api/chat", chat());
    expect(refused.status).toBe(429);
    expect(asked.map((a) => a.path)).toEqual(["/api/title", "/api/title"]);
    expect(await (await link.request("GET", "/models")).json()).toMatchObject({ guest: { perDay: 2, left: 0 } });
    // Counted on disk, so the host can show the owner today's number.
    c.send({ t: "guest-usage", id: 5 });
    await vi.waitFor(() => expect(c.out.find((m) => m.t === "reply" && m.id === 5)).toMatchObject({ ok: true, value: { p1: 2 } }));
    link.close();
  });

  it("is refused once the invite has ended", async () => {
    const c = await computer({ label: "Sam", perDay: 0, until: Date.now() - 1 });
    const link = anywhereLink({ origin: RELAY, room: c.room, key: c.key });
    const res = await link.request("POST", "/api/chat", chat());
    expect(res.status).toBe(403);
    expect(asked).toEqual([]);
    link.close();
  });
});

describe("a device that isn't a page of the site (ngtr, the extension, the desktop app's window)", () => {
  /** A store in memory, as `ngtr` keeps its own file, and a reach that knows one relay. */
  function device(relay: string | null) {
    const kept = new Map<string, KeptComputer>();
    setComputerStore({
      list: async () => [...kept.values()],
      get: async (id) => kept.get(id),
      put: async (c) => void kept.set(c.id, c),
      delete: async (id) => void kept.delete(id),
    });
    setAnywhereReach({ name: () => "ngtr on Linux", extractable: true, relayFor: async (site) => (site === null || site === relay ? relay : null) });
    return kept;
  }

  it("uses a computer it keeps itself, through that computer's relay", async () => {
    const c = await computer();
    const kept = device(RELAY);
    const id = anywhereId(c.room);
    kept.set(id, { id, name: "Studio Mac", platform: "darwin", models: [{ id: MODEL }], room: c.room, key: c.key, relay: RELAY, pairedAt: 1 });
    const res = await anywhereRequest(`ext:${id}:${MODEL}`, "/api/chat", { method: "POST", body: JSON.stringify(chat({ model: `ext:${id}:${MODEL}` })) });
    expect(asked[0]?.body).toMatchObject({ model: ID });
    const text = res.text();
    write("data: hi\n\n");
    reply!.close();
    expect(await text).toBe("data: hi\n\n");
    expect((await keptComputers()).map((k) => k.id)).toEqual([id]);
  });

  it("joins from a pasted link with a key it can keep, and is listed with the computer's models", async () => {
    const c = await computer();
    device(RELAY);
    c.send({ t: "pair", id: 7, relay: RELAY, access: "watch", use: "models" });
    await vi.waitFor(() => expect(c.out.some((m) => m.t === "reply" && m.id === 7)).toBe(true));
    const r = c.out.find((m) => m.t === "reply" && m.id === 7) as Extract<FromHost, { t: "reply" }>;
    const { link } = (r.ok ? r.value : {}) as { link: string };
    const { offer, site } = readLink(link);
    const joining = joinComputer(offer, null, () => undefined, site);
    // The main process stores the new pairing and gives the host the list again, as in the app.
    await vi.waitFor(() => expect(c.out.some((m) => m.t === "paired")).toBe(true), { timeout: 5000 });
    const paired = (c.out.find((m) => m.t === "paired") as { pairing: PhonePairing }).pairing;
    expect(paired).toMatchObject({ name: "ngtr on Linux", use: "models" });
    c.send({ t: "phones", list: [c.pairing, paired] });
    const joined = await joining;
    expect(joined).toMatchObject({ name: "Studio Mac", relay: RELAY, models: [{ id: MODEL, context_length: 8192, vision: true }] });
    expect(joined.key.extractable).toBe(true);
  }, 15_000);

  it.each([
    ["a link for a site it can't reach", "https://other.test", "This link is for https://other.test"],
    ["the account's computers with no relay to reach them", null, "isn’t set up to reach your computers"],
  ])("refuses %s before sending anything", async (_n, site, words) => {
    device(site === null ? null : RELAY);
    const sent = vi.fn();
    vi.stubGlobal("fetch", sent);
    await expect(joinComputer({ room: "abcdefghijklmnopqrstuv", desktopKey: "k".repeat(60) }, null, () => undefined, site)).rejects.toThrow(words);
    expect(sent).not.toHaveBeenCalled();
  });

  it.each([
    ["a computer's link", `https://relay.test/pair/models#v=2&r=abcdefghijklmnopqrstuv&k=${"k".repeat(43)}`, "https://relay.test"],
    ["with spaces around it", ` https://relay.test/pair/models#v=2&r=abcdefghijklmnopqrstuv&k=${"k".repeat(43)}\n`, "https://relay.test"],
    ["a Code pairing link", `https://relay.test/pair#v=2&r=abcdefghijklmnopqrstuv&k=${"k".repeat(43)}`, null],
    ["plain http to another machine", `http://relay.test/pair/models#v=2&r=abcdefghijklmnopqrstuv&k=${"k".repeat(43)}`, null],
    ["a broken offer", "https://relay.test/pair/models#v=1&r=short&k=x", null],
    ["not an address", "pair/models", null],
  ])("reads %s", (_n, link, site) => {
    if (site) expect(readLink(link).site).toBe(site);
    else expect(() => readLink(link)).toThrow("isn’t a Local Anywhere link");
  });
});
