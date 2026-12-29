/**
 * The chats' worker as the native app's host runs it: the real bundle in a real thread, through the real loopback door,
 * with a made-up server behind it. What the chats themselves do is web/src/lib/workspace/headless.test.ts.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";
import { startHostProcess, type ToHost } from "@/lib/agent/node/host-process";
import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { mergeHandover } from "@/lib/handover/merge";
import { localConnectionId } from "@/lib/models/local-label";
import type { LocalStatus } from "@/lib/models/local-models";
import { encodeDeviceConnections, externalModelId } from "@/lib/models/providers";
import { exportKey, offerToFragment, startPairing } from "@/lib/pairing/channel";
import { connectRelay } from "@/lib/pairing/relay-client";
import { applyChatEvent, type ChatEvent, type ChatState } from "@/lib/workspace/protocol";
import type { CodePart } from "@/lib/workspace/worker";

import { workspaceBundle } from "../../scripts/workspace-bundle.mjs";

import { readFiles } from "./attachments";
import { addDocuments } from "./documents";
import { openDoor } from "./door";
import { openWorkspace } from "./workspace";

const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-workspace-"));
const file = path.join(dir, "chats.db");
let account: object = { status: "signed-out", server: "https://example.test", error: null };
let code: CodePart = { settings: DEFAULT_CODE_SETTINGS, skillsOff: ["review"] };
let door: Awaited<ReturnType<typeof openDoor>>;
let w: ReturnType<typeof openWorkspace>;
let state: ChatState | null = null;
const notices: string[] = [];
const asked: { path: string; body: string }[] = [];
/** The other computers' keys, as the host keeps them. */
let computers: unknown = null;
/** The models picked to listen and to speak, and what they were given. */
let picked: LocalStatus | null = null;
const given: { channel: string; arg: Record<string, unknown> }[] = [];
const inRoom = (req: Request) => (req.method === "POST" ? POST : GET)(req, { params: Promise.resolve({ room: new URL(req.url).pathname.split("/").pop()! }) });

async function answer(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/relay/")) return inRoom(req);
  asked.push({ path: url.pathname, body: await req.text() });
  if (url.pathname === "/api/auth/session") return Response.json({ mode: "optional", user: null, announcement: "" });
  if (url.pathname === "/api/models") return Response.json({ data: [{ id: "small-model", context_length: 32_000, video: true }] });
  if (url.pathname === "/api/chat") {
    const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    return new Response(`${chunk({ content: "Hello " }, null)}${chunk({ content: "there" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  }
  return Response.json({ error: "Not here." }, { status: 404 });
}

/** What was said about saving. */
const unsaved: (string | null)[] = [];
const open = () =>
  openWorkspace({
    script: path.join(dir, "worker.cjs"),
    data: () => ({ file, door, platform: "linux", locale: "en", language: null, languages: ["en-GB"] }),
    call: async (channel, arg) => {
      if (channel === "account:status") return account;
      if (channel === "agent:providers-get") return { keychain: true, providers: null, search: null };
      if (channel === "computers:read") return computers;
      if (channel === "computers:write") return void (computers = arg);
      if (channel === "chat:mcp-tools") return { servers: [] };
      if (channel === "local-models:status" && picked) return picked;
      if (channel === "local-models:transcribe") {
        given.push({ channel, arg: arg as Record<string, unknown> });
        return "Buy sun cream.";
      }
      if (channel === "local-models:speak" || channel === "voice:system") {
        given.push({ channel, arg: arg as Record<string, unknown> });
        if ((arg as { id?: string }).id === "broken") throw new Error("It didn't load.");
        return new Uint8Array([82, 73, 70, 70]);
      }
      throw new Error("Not in this test.");
    },
    notice: (channel, data) => {
      notices.push(channel);
      if (channel === "chat:event" && state) state = applyChatEvent(state, data as ChatEvent);
    },
    unsaved: (error) => void unsaved.push(error),
    code: { get: () => code, change: async (c) => (code = c) },
  });
const load = async () => (state = (await w.state()) as ChatState);
const until = (ok: () => unknown) => vi.waitFor(() => expect(ok()).toBeTruthy(), { timeout: 10_000, interval: 10 });

beforeAll(async () => {
  await build({ ...workspaceBundle, outfile: path.join(dir, "worker.cjs"), sourcemap: false });
  door = await openDoor(answer);
  w = open();
}, 60_000);
afterAll(async () => {
  await w.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** Another computer with Local Anywhere on, through the real relay, pairing and agent host; only its model is made up. */
async function sharingComputer() {
  const site = "https://example.test";
  const own = "http://127.0.0.1:9";
  const id = externalModelId(localConnectionId("small"), "small");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${site}/api/relay/`)) return inRoom(new Request(url, init));
    if (url === `${own}/api/models`) return Response.json({ data: [{ id, provider: { id: localConnectionId("small"), kind: "custom", label: "This Mac: Small" } }] });
    const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    if (url === `${own}/api/chat`) return new Response(`${chunk({ content: "From the studio" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
    return Response.json({ error: "Not here." }, { status: 404 });
  });
  let deliver: (e: { data: unknown }) => void = () => {};
  startHostProcess({ on: (_e, fn) => void (deliver = fn), postMessage: () => undefined });
  const send = (data: ToHost) => deliver({ data });
  const providers = encodeDeviceConnections([{ id: localConnectionId("small"), kind: "custom", label: "This Mac: Small", baseUrl: "http://127.0.0.1:5000/v1", key: "k", models: ["small"] }]);
  send({ t: "init", origin: own, token: "secret", dir: path.join(dir, "studio"), providers, phones: [], computer: { name: "Studio", platform: "darwin" } });
  const { offer, accept } = await startPairing();
  let key = "";
  const relay = connectRelay({
    origin: site,
    room: offer.room,
    as: "desktop",
    onOnline: () => undefined,
    onFrame: (frame) =>
      void accept(frame).then(async (a) => {
        if (!a) return;
        key = await exportKey(a.key);
        await relay.post(a.welcome);
        relay.close();
        send({ t: "phones", list: [{ id: "p1", name: a.name, relay: site, room: offer.room, key, createdAt: 1, access: "watch", use: a.use }] });
      }),
  });
  return { link: `${site}/pair/models#${offerToFragment(offer)}`, key: () => key, close: () => send({ t: "phones", list: [] }) };
}

describe("the chats' worker", () => {
  it("answers with the state, and streams a reply through the door", async () => {
    await load();
    await until(() => state!.models.length === 1);
    expect(await w.command({ type: "send", text: "Hi" })).toEqual({ sent: true });
    await until(() => state!.messages.at(-1)?.content === "Hello there" && !state!.replying.length);
    expect(JSON.parse(asked.find((a) => a.path === "/api/chat")!.body)).toMatchObject({ model: "small-model" });
    expect(state).toEqual(await w.state());
    await expect(w.command({ type: "nonsense" })).rejects.toThrow("can't do that");
  });

  it("has a notice wait at the first start until the welcome is closed, and no longer", async () => {
    expect((await load()).welcome).toBeTruthy();
    let told = false;
    const notice = w.welcomed().then(() => (told = true));
    // Asked after it, so the notice has had its answer by now.
    await w.state();
    await new Promise((r) => setTimeout(r, 50));
    expect(told).toBe(false);
    await w.command({ type: "welcome.close" });
    await notice;
    await w.welcomed();
  });

  it("takes Code's settings from the host and gives changes back", async () => {
    await w.command({ type: "look", theme: "dark" });
    expect(state!.look.theme).toBe("dark");
    // Unchanged ones aren't sent back.
    expect(code.skillsOff).toEqual(["review"]);
  });

  it("reads a folder into a knowledge base whole, and says what it left out", async () => {
    const folder = path.join(dir, "Manuals");
    mkdirSync(path.join(folder, "node_modules"), { recursive: true });
    mkdirSync(path.join(folder, "kitchen"));
    writeFileSync(path.join(folder, "kitchen", "kettle.txt"), "x".repeat(150_000));
    writeFileSync(path.join(folder, "node_modules", "skipped.txt"), "no");
    writeFileSync(path.join(folder, "empty.md"), " ");
    const { id } = (await w.command({ type: "knowledge.create", name: "Manuals" })) as { id: string };
    await addDocuments({ base: id, paths: [folder] }, w.command);
    const { knowledge } = (await w.state()) as ChatState;
    // More than a message holds, and not cut.
    expect(knowledge.bases[0].sources).toEqual([expect.objectContaining({ name: "kettle.txt", path: "Manuals/kitchen/kettle.txt", chars: 150_000 })]);
    expect(knowledge.bases[0].sources[0].cut).toBeUndefined();
    expect(knowledge.error).toContain("empty.md");
    expect(knowledge.reading[id]).toBe(0);

    mkdirSync(path.join(dir, "Nothing"));
    await addDocuments({ base: id, paths: [path.join(dir, "Nothing")] }, w.command);
    expect(((await w.state()) as ChatState).knowledge).toMatchObject({ error: expect.stringContaining("Nothing in that folder"), reading: { [id]: 0 } });
  });

  it("sends an attached video and the whole of a long document, which the chat itself doesn't hold", async () => {
    const [clip, long] = [path.join(dir, "clip.mp4"), path.join(dir, "log.txt")];
    // An MP4's index alone: two and a half seconds.
    const mvhd = Buffer.alloc(108);
    mvhd.writeUInt32BE(108, 0);
    mvhd.write("mvhd", 4);
    mvhd.writeUInt32BE(600, 20);
    mvhd.writeUInt32BE(1500, 24);
    writeFileSync(clip, Buffer.concat([Buffer.from([0, 0, 0, 116]), Buffer.from("moov"), mvhd]));
    writeFileSync(long, `${"The pump ran all day.\n".repeat(9_000)}The code word is heron.\n`);
    const keep = async (id: string, text: string) => void (await w.command({ type: "attachment.keep", id, text }));
    const read = await readFiles({ files: [clip, long], videos: true }, keep);
    expect(read).toMatchObject({ error: null, attachments: [{ name: "clip.mp4", kind: "video", duration: 3, text: "" }, { name: "log.txt", truncated: true, full: true }] });

    await w.command({ type: "new" });
    const before = asked.length;
    await w.command({ type: "send", text: "What is the code word heron?", attachments: read.attachments });
    await until(() => state!.messages.at(-1)?.content === "Hello there");
    const sent = asked.slice(before).find((a) => a.path === "/api/chat")!.body;
    expect(sent).toContain(`data:video/mp4;base64,${readFileSync(clip).toString("base64")}`);
    expect(sent).toContain("The code word is heron.");
    expect(JSON.stringify(state)).not.toContain("data:video");

    // One that doesn't watch videos, one that isn't a video, and Code, which takes none.
    expect((await readFiles({ files: [clip], videos: false }, keep)).error).toMatch(/can't watch videos/);
    writeFileSync(clip, "words");
    expect((await readFiles({ files: [clip], videos: true }, keep)).error).toMatch(/clip\.mp4/);
    expect((await readFiles({ files: [clip] })).error).toMatch(/chats only/);
  });

  it("uses another computer's models by its link, and keeps its key only where the host does", async () => {
    vi.stubEnv("NEURALGTR_PHONE_RELAY", "on");
    const studio = await sharingComputer();
    await w.command({ type: "computers.join", link: studio.link });
    await until(() => state!.computers.join.status === "connected");
    expect(state!.computers.list).toMatchObject([{ name: "Studio", reach: "live", about: [{ words: "1 model" }] }]);
    const model = await vi.waitFor(() => {
      const m = state!.models.find((x) => x.provider?.label === "Studio");
      expect(m).toBeTruthy();
      return m!;
    });

    // Sealed by the host: not in the chats' file, not in what the app is told.
    const [kept] = JSON.parse(String(computers)) as { key: string; room: string }[];
    expect(kept.key).toBe(studio.key());
    for (const text of [readFileSync(file, "latin1"), JSON.stringify(state)]) for (const secret of [kept.key, kept.room]) expect(text).not.toContain(secret);

    // A chat with it goes there, and not to the app's own server.
    const before = asked.length;
    await w.command({ type: "new" });
    await w.command({ type: "model", id: model.id });
    await w.command({ type: "send", text: "Hello over there" });
    await until(() => state!.messages.at(-1)?.content === "From the studio");
    expect(asked.slice(before).filter((a) => a.body.includes("Hello over there"))).toEqual([]);

    const [{ id }] = state!.computers.list;
    await w.command({ type: "computers.remove", id });
    expect([state!.computers.list, computers]).toEqual([[], null]);
    studio.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }, 30_000);

  it("hands a recording to the model that listens, and gives back what one says, as bytes", async () => {
    const pick = (listenWith: string, speakWith: string) => {
      picked = {
        server: null,
        hardware: { platform: "linux", arch: "x64", memory: 32e9, cpus: 8, gpu: null, freeDisk: 100e9 },
        gateway: null,
        models: [],
        found: [],
        mlx: { available: false, installed: false, outdated: false },
        engines: null,
        cache: { gb: 0, size: 0 },
        settings: { idleMinutes: 15, context: 0, speakWith, speakVoice: "bella", listenWith, loadWhen: "message", loadIn: "both" },
        folder: { path: "/models", custom: false },
        suggestions: [],
        better: null,
        catalogUpdated: "2026-12-20",
        download: { status: "idle" },
      };
      w.event("local-models:changed", picked);
    };
    const audio = Buffer.from("RIFF made-up").toString("base64");
    await expect(w.command({ type: "voice.transcribe", audio })).rejects.toThrow();
    pick("whisper", "kokoro");
    await vi.waitFor(async () => expect(await w.command({ type: "voice.transcribe", audio })).toBe("Buy sun cream."));
    expect(Buffer.from(given.at(-1)!.arg.audio as Uint8Array).toString()).toBe("RIFF made-up");

    // Read aloud, piece by piece.
    const pieces = (await w.command({ type: "voice.sentences", text: "# Tea\n\n**Boil** the water. `Wait`." })) as string[];
    expect(pieces).toEqual(["Tea Boil the water. Wait."]);
    const wav = new Uint8Array([82, 73, 70, 70]);
    expect(await w.command({ type: "voice.speak", text: pieces[0] })).toEqual(wav);
    expect(given.at(-1)).toEqual({ channel: "local-models:speak", arg: { id: "kokoro", text: pieces[0], voice: "bella" } });
    // One that doesn't load leaves it to the computer's own voice.
    pick("whisper", "broken");
    await vi.waitFor(async () => {
      expect(await w.command({ type: "voice.speak", text: "Hallo.", language: "de" })).toEqual(wav);
      expect(given.at(-1)).toEqual({ channel: "voice:system", arg: { text: "Hallo.", language: "de" } });
    });
  });

  it("starts again on signing in, with everything kept", async () => {
    const [title] = Object.values(state!.chats).map((c) => c.title);
    account = { status: "signed-in", server: "https://example.test", user: { id: "u1", email: "sam@example.test", name: "Sam" } };
    w.event("account:changed", account);
    await until(() => notices.includes("chat:reset"));
    await load();
    expect(Object.values(state!.chats).map((c) => c.title)).toContain(title);
    expect(state!.look.theme).toBe("dark");
  });

  it("says that nothing can be saved", async () => {
    const other = new DatabaseSync(file);
    other.exec("CREATE TRIGGER full BEFORE INSERT ON local BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    try {
      await w.command({ type: "rename", id: Object.values(state!.chats).find((c) => !c.empty)!.id, title: "Not on disk yet" });
      await until(() => unsaved.length === 1);
      expect(unsaved).toEqual(["database or disk is full"]);
    } finally {
      other.exec("DROP TRIGGER full");
      other.close();
    }
  });

  it("saves as it stops, for the user alone", async () => {
    await w.command({ type: "rename", id: Object.values(state!.chats).find((c) => !c.empty)!.id, title: "Kept at the end" });
    await w.stop();
    await expect(w.state()).rejects.toThrow("closing");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    w = open();
    await load();
    expect(Object.values(state!.chats).map((c) => c.title)).toContain("Kept at the end");
  });

  it("starts with what came from the Electron app, and gives Code its settings", async () => {
    await load();
    const mine = Object.keys(state!.chats).length;
    await w.stop();
    const preferences = { theme: "dark", look: null, language: "auto", code: { ...DEFAULT_CODE_SETTINGS, instructions: "Use tabs." }, skillsOff: ["ship"] };
    await mergeHandover(file, [
      { kind: "settings", id: "setup", value: { chat: { temperature: 0.3 }, preferences, shortcuts: {}, noPlace: false } },
      { kind: "chats", id: "old", value: { id: "old", title: "From before", updatedAt: 1, messages: [{ id: "m", role: "user", content: "Hello" }] } },
    ]);
    w = open();
    await load();
    expect(Object.values(state!.chats).map((c) => c.title)).toContain("From before");
    expect(Object.keys(state!.chats)).toHaveLength(mine + 1);
    await until(() => code.settings.instructions === "Use tabs.");
    // Turned off in either app stays off.
    expect(code.skillsOff).toEqual(expect.arrayContaining(["ship"]));
  });
});
