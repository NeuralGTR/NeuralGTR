import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { HeadlessWorkspace } from "./headless";
import { becomePage } from "./page/page";
import { applyChatEvent, type ChatEvent, type ChatState } from "./protocol";
import { chatEvents } from "./publish";

/**
 * The app's chats without a page, against a made-up server and main process: what a native client asks and is told.
 * It also records what the Rust client (app/crates/ngtr-chat) is checked against, as app-fixtures.test.ts does for Code:
 * after a change on purpose, `npx vitest run src/lib/workspace -u`, then `cargo test` in app/.
 */
const FIXTURE = path.resolve(import.meta.dirname, "../../../../app/fixtures/chats.json");
const KEY = "made-up-key-1234";

/** A reply the test writes as it goes. */
interface Reply {
  body: { model: string; messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
  say(text: string): void;
  think(text: string): void;
  call(name: string, args: unknown): void;
  end(): void;
  stopped: boolean;
}

let w: HeadlessWorkspace;
let close: () => void;
let clock = Date.UTC(2026, 0, 1);
let folded: ChatState;
// The recording has the zone in it.
process.env.TZ = "UTC";
const crashes: unknown[] = [];
const replies: Reply[] = [];
const kept: Record<string, unknown> = { providers: null, search: null };
let refuse: { status: number; error: string } | null = null;
let reloaded = 0;
const listeners = new Map<string, (data: unknown) => void>();

function reply(init: RequestInit): Response {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
  const chunk = (delta: object, more: object = {}) => out.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null, ...more }] })}\n\n`));
  const finish = (reason: string) => {
    chunk({}, { finish_reason: reason });
    out.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 } })}\n\ndata: [DONE]\n\n`));
    out.close();
  };
  const r: Reply = {
    body: JSON.parse(String(init.body)) as Reply["body"],
    stopped: false,
    say: (content) => chunk({ content }),
    think: (reasoning_content) => chunk({ reasoning_content }),
    call(name, args) {
      chunk({ tool_calls: [{ index: 0, id: `call${replies.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
      finish("tool_calls");
    },
    end: () => finish("stop"),
  };
  init.signal?.addEventListener("abort", () => {
    r.stopped = true;
    out.error(new DOMException("Aborted", "AbortError"));
  });
  replies.push(r);
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
}

async function server(url: string, init: RequestInit): Promise<Response> {
  switch (url.split("?")[0]) {
    case "/api/auth/session":
      return Response.json({ mode: "optional", user: null, announcement: "" });
    case "/api/models":
      return Response.json({ data: [{ id: "small-model", context_length: 32_000 }, { id: "large-model", context_length: 128_000, vision: true }] });
    case "/api/title":
      return Response.json({ title: "A trip to the coast" });
    case "/api/memory":
      return Response.json({ ops: [] });
    case "/api/chat":
      if (refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
      return reply(init);
    default:
      return Response.json({ error: "Not here." }, { status: 404 });
  }
}

async function main(channel: string, arg: unknown): Promise<unknown> {
  const a = arg as { name?: string; value?: string | null };
  switch (channel) {
    case "agent:providers-get":
      return { keychain: true, providers: kept.providers, search: kept.search };
    case "agent:providers":
      Object.assign(kept, arg);
      return null;
    case "account:status":
      return { status: "signed-out", server: "https://example.test", error: null };
    case "chat:mcp-tools":
      return { servers: [] };
    default:
      throw new Error(`Not in this test: ${channel} ${a?.name ?? ""}`);
  }
}

const until = (ok: () => unknown) => vi.waitFor(() => expect(ok()).toBeTruthy(), { timeout: 5000, interval: 5 });
const last = () => w.state().messages.at(-1)!;
const idle = () => until(() => !w.state().replying.length && !w.state().streaming.length);
const next = async (n = replies.length) => {
  await until(() => replies.length > n);
  return replies[n];
};
/** Sends and gives the reply that starts. */
async function send(text: string, more: object = {}): Promise<Reply> {
  const n = replies.length;
  expect(await w.command({ type: "send", text, ...more })).toEqual({ sent: true });
  return next(n);
}

/** What commands answered, for the Rust types of the answers. */
const answers: { type: string; answer: unknown }[] = [];
async function answer(cmd: { type: string } & Record<string, unknown>): Promise<unknown> {
  const got = JSON.parse(JSON.stringify((await w.command(cmd)) ?? null)) as unknown;
  // A connection's id is random; the recording is the same every time.
  const connections = (got as { connections?: object[] } | null)?.connections?.map((c, i) => ({ ...c, id: `connection${i + 1}` }));
  answers.push({ type: cmd.type, answer: connections ? { ...(got as object), connections } : got });
  return got;
}

const recorded: { did: string; events: unknown[]; state: ChatState }[] = [];
let before: ChatState;
/** Writes down what a client is told between two moments of the test; the clock moves on. */
function record(did: string): void {
  const state = JSON.parse(JSON.stringify(w.state())) as ChatState;
  // Told as one step, so how often the timer fired meanwhile doesn't show.
  let { seq } = before;
  const events = chatEvents(before, state).map((ev) => ({ ...ev, seq: ++seq }));
  before = { ...state, seq };
  recorded.push({ did, events, state: before });
  // What was really sent adds up to the same.
  expect(JSON.parse(JSON.stringify(folded))).toEqual(state);
  clock += 60_000;
}

beforeAll(async () => {
  let n = 0;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
  const page = becomePage({
    file: ":memory:",
    languages: ["en"],
    reload: () => void reloaded++,
    request: server,
    bridge: {
      platform: "linux",
      window: "main",
      language: null,
      call: (channel, arg) =>
        main(channel, arg).then(
          (value) => ({ ok: true as const, value }),
          (e: Error) => ({ ok: false as const, error: e.message }),
        ),
      on: (channel, fn) => {
        listeners.set(channel, fn);
        return () => listeners.delete(channel);
      },
    },
  });
  const { startWorkspace } = await import("./headless");
  const { emptyState } = await import("./state");
  folded = before = emptyState();
  recorded.push({ did: "nothing", events: [], state: before });
  w = await startWorkspace("en", (ev: ChatEvent) => (folded = applyChatEvent(folded, JSON.parse(JSON.stringify(ev)) as ChatEvent)), (e) => crashes.push(e));
  close = () => {
    w.stop();
    page.close();
  };
  await until(() => w.state().models.length && w.state().account.status === "signed-out");
});
afterAll(() => {
  close();
  vi.restoreAllMocks();
});

describe("chats without a page", () => {
  it("starts on an empty chat with a model picked", () => {
    const s = w.state();
    expect(s.settings.model).not.toBe("");
    expect(s.chats[s.open!].empty).toBe(true);
    record("start");
  });

  it("streams a reply with its thinking, then names the chat", async () => {
    const r = await send("Plan a day at the sea");
    expect(r.body.messages.at(-1)).toMatchObject({ role: "user" });
    r.think("Weather first.");
    await until(() => last().reasoning === "Weather first.");
    record("thinking");
    r.say("Start **early**");
    await until(() => last().content === "Start **early**");
    record("text");
    r.say(", swim 🏊, then eat.");
    r.end();
    await idle();
    await until(() => w.state().chats[w.state().open!].title === "A trip to the coast");
    expect(last().stats?.prompt).toBe(900);
    record("reply");
  });

  it("runs a tool the model calls and goes on", async () => {
    const r = await send("Remember that I burn easily");
    const offered = r.body.tools!.map((t) => t.function.name);
    expect(offered).toContain("remember");
    // Python needs a browser's worker.
    expect(offered).not.toContain("run_python");
    r.call("remember", { text: "Burns easily in the sun" });
    const after = await next();
    after.say("Noted.");
    after.end();
    await idle();
    const s = w.state();
    expect(s.memories.map((m) => m.text)).toEqual(["Burns easily in the sun"]);
    expect(s.messages.at(-2)?.codeRun).toMatchObject({ tool: "remember", ok: true });
    const entries = (await answer({ type: "entries" })) as { tools?: string[]; summary?: string }[];
    expect(entries.find((e) => e.tools)?.summary).toBeTruthy();
    record("tool");
  });

  it("queues a message while a reply is written, and stops one", async () => {
    const r = await send("Tell me about tides");
    r.say("Tides are");
    await until(() => last().content === "Tides are");
    await w.command({ type: "send", text: "And about waves" });
    expect(w.state().queue.map((q) => q.text)).toEqual(["And about waves"]);
    record("queued");
    await w.command({ type: "queue.remove", id: w.state().queue[0].id });
    await w.command({ type: "stop" });
    await idle();
    expect(r.stopped).toBe(true);
    expect(last()).toMatchObject({ content: "Tides are", finish: "stopped" });
    record("stopped");
  });

  it("regenerates a reply and goes back to the first version", async () => {
    await w.command({ type: "regenerate" });
    const r = await next(replies.length - 1).then(async (x) => (x.stopped ? next() : x));
    r.say("The moon pulls the sea.");
    r.end();
    await idle();
    expect(last()).toMatchObject({ content: "The moon pulls the sea.", versions: { index: 1, count: 2 } });
    record("version");
    await w.command({ type: "version", id: last().id, to: 0 });
    expect(last().content).toBe("Tides are");
  });

  it("says why a reply failed, and can be asked again", async () => {
    refuse = { status: 400, error: "The model server refused this." };
    await w.command({ type: "send", text: "Hello?" });
    await until(() => last().content.includes("The model server refused this."));
    await idle();
    refuse = null;
    record("failed");
  });

  it("keeps an attached file's text to itself until it is asked for", async () => {
    const file = { id: "f1", name: "notes.txt", size: 11, kind: "text", text: "low at nine", truncated: false };
    const r = await send("What does it say?", { attachments: [file] });
    expect(JSON.stringify(r.body.messages)).toContain("low at nine");
    r.say("Low at nine.");
    r.end();
    await idle();
    const [a] = w.state().messages.at(-2)!.attachments!;
    expect(a).toEqual({ id: "f1", name: "notes.txt", size: 11, kind: "text", truncated: false, chars: 11 });
    expect(await w.command({ type: "attachment.text", id: "f1" })).toBe("low at nine");
    record("attachment");
  });

  it("keeps projects, settings, the canvas and the list of chats", async () => {
    const first = w.state().open!;
    const { id: project } = (await answer({ type: "project.save", name: "Holiday", instructions: "Be brief." })) as { id: string };
    await w.command({ type: "move", id: first, project });
    await w.command({ type: "rename", id: first, title: "The sea" });
    await w.command({ type: "pin", id: first, on: true });
    await w.command({ type: "settings", change: { temperature: 0.2, helperModel: "small-model" } });
    await w.command({ type: "model", id: "large-model" });
    await w.command({ type: "canvas", doc: { content: "# Packing\nTowel" } });
    expect(w.state()).toMatchObject({ canvas: { title: "Packing", open: true }, settings: { model: "large-model", temperature: 0.2 } });
    expect(w.state().chats[first]).toMatchObject({ title: "The sea", pinned: true, projectId: project });
    expect(await answer({ type: "search", query: "tides" })).toMatchObject([{ id: first, snippet: { match: "tides" } }]);
    await answer({ type: "search", query: "sea" });
    await answer({ type: "export", id: first });
    const { text } = (await w.command({ type: "backup" })) as { text: string };
    expect(await answer({ type: "backup.add", text })).toMatchObject({ added: 0 });
    record("organized");
    await w.command({ type: "new" });
    await w.command({ type: "private", on: true });
    const hidden = w.state().open!;
    expect(w.state().chats[hidden].private).toBe(true);
    record("private");
    await w.command({ type: "open", id: first });
    expect(w.state().chats[hidden]).toBeUndefined();
    await w.command({ type: "new" });
    await w.command({ type: "delete", id: first });
    expect(w.state().chats[first]).toBeUndefined();
    record("deleted");
  });

  it("refuses what isn't a command, a setting or an open chat, in words", async () => {
    await expect(w.command({ type: "constructor" })).rejects.toThrow("can't do that");
    await expect(w.command({ type: "settings", change: { temperature: "hot" } })).rejects.toThrow("Not a setting: temperature");
    await expect(w.command({ type: "settings", change: { __proto__x: 1 } })).rejects.toThrow("Not a setting");
    await expect(w.command({ type: "send", text: "x", chat: "another" })).rejects.toThrow("Another chat");
    await expect(w.command({ type: "open", id: "gone" })).rejects.toThrow("isn't there");
  });

  it("asks for a place before a message that needs one", async () => {
    expect(await answer({ type: "send", text: "What's the weather near me?" })).toEqual({ sent: false, ask: "place" });
    const r = await send("What's the weather near me?", { place: { location: "Lisbon" } });
    expect(JSON.stringify(r.body.messages)).toContain("Lisbon");
    r.say("Sunny.");
    r.end();
    await idle();
  });

  it("keeps memories, and gives them to the model", async () => {
    await w.command({ type: "memory.add", text: "Drinks green tea", category: "preference" });
    const { id } = w.state().memories.find((m) => m.text === "Drinks green tea")!;
    await w.command({ type: "memory.change", id, text: "Drinks black tea", pinned: true });
    expect(w.state().memories.find((m) => m.id === id)).toMatchObject({ text: "Drinks black tea", pinned: true, category: "preference" });
    await w.command({ type: "new" });
    const r = await send("Suggest a drink");
    expect(JSON.stringify(r.body.messages)).toContain("Drinks black tea");
    r.say("Tea.");
    r.end();
    await idle();
    await expect(w.command({ type: "memory.add", text: "x", category: "secret" })).rejects.toThrow("category");
    await w.command({ type: "memory.clear" });
    expect(w.state().memories).toEqual([]);
    record("memories");
  });

  it("keeps documents, searches them for a chat, and passes them on as a file", async () => {
    const { id } = (await w.command({ type: "knowledge.create", name: "Manuals" })) as { id: string };
    const file = { id: "doc1", name: "kettle.txt", size: 40, kind: "text", text: "The kettle descales with citric acid.", truncated: false };
    await w.command({ type: "knowledge.files.add", id, files: [file] });
    expect(w.state().knowledge).toMatchObject({ error: null, bases: [{ name: "Manuals", sources: [{ name: "kettle.txt", chars: 37 }] }] });
    await w.command({ type: "new" });
    await w.command({ type: "knowledge.use", id: w.state().open, bases: [id] });
    const r = await send("How do I descale the kettle?");
    expect(JSON.stringify(r.body.messages)).toContain("citric acid");
    r.say("With citric acid.");
    r.end();
    await idle();
    record("knowledge");

    const saved = (await answer({ type: "knowledge.export", id })) as { name: string; text: string };
    await w.command({ type: "knowledge.remove", id });
    expect(w.state().knowledge.bases).toEqual([]);
    await w.command({ type: "knowledge.import", ...saved });
    expect(w.state().knowledge.bases).toMatchObject([{ name: "Manuals", sources: [{ name: "kettle.txt" }] }]);
    await w.command({ type: "knowledge.import", name: "holiday.json", text: "{}" });
    expect(w.state().knowledge.error).toContain("holiday.json");
    record("a file that isn't one");
  });

  it("keeps a provider's key in the keychain and never gives it back", async () => {
    await w.command({ type: "provider.save", kind: "openai", label: "Mine", baseUrl: "https://api.openai.com/v1", key: KEY, models: "", headers: "", where: "device" });
    expect(JSON.stringify(kept)).not.toBe(JSON.stringify({ providers: null, search: null }));
    const list = (await answer({ type: "providers" })) as { connections: { id: string; keyHint: string }[] };
    expect(list.connections).toMatchObject([{ label: "Mine", where: "device", keyHint: "1234" }]);
    expect(JSON.stringify([list, w.state(), folded])).not.toContain(KEY);
    await w.command({ type: "provider.remove", id: list.connections[0].id, where: "device" });
    expect(await w.command({ type: "providers" })).toMatchObject({ connections: [] });
  });

  it("starts again when the app signs in", async () => {
    listeners.get("account:changed")!({ status: "waiting", server: "https://example.test" });
    await until(() => w.state().account.status === "waiting");
    listeners.get("account:changed")!({ status: "signed-in", server: "https://example.test", user: { id: "u1", email: "sam@example.test", name: "Sam" } });
    await until(() => reloaded === 1);
    expect(crashes).toEqual([]);
  });

  it("has no command the Rust client doesn't", async () => {
    const { COMMAND_NAMES } = await import("./commands");
    // Written by hand, one of each: what the Rust types write and read (app/crates/ngtr-chat/src/command.rs).
    const examples = JSON.parse(readFileSync(path.join(path.dirname(FIXTURE), "chat-commands.json"), "utf8")) as { type: string }[];
    expect(examples.map((c) => c.type).sort()).toEqual([...COMMAND_NAMES].sort());
  });

  it("records it for the Rust client", async () => {
    const rows = recorded.map((r) => JSON.stringify(r)).join(",\n");
    await expect(`[\n${rows}\n]\n`).toMatchFileSnapshot(FIXTURE);
    const said = answers.map((a) => JSON.stringify(a)).join(",\n");
    expect(said).not.toContain(KEY);
    await expect(`[\n${said}\n]\n`).toMatchFileSnapshot(path.join(path.dirname(FIXTURE), "chat-answers.json"));
  });
});
