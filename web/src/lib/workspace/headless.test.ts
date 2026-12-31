import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PluginInfo } from "@/lib/agent/plugins";
import type { CodeHook, McpServerInput, McpServerView } from "@/lib/agent/sessions";
import type { AccountDetails } from "@/lib/accounts/types";
import type { ApiStatus } from "@/lib/models/local-api-status";
import type { DownloadState, ImportView, LocalModel, LocalStatus, RepoFiles, SearchResult, Suggestion } from "@/lib/models/local-models";
import type { ShownPhone } from "@/lib/pairing/shown";
import { type AccountConnection, decodeDeviceConnections, externalModelId, PROVIDERS_HEADER } from "@/lib/models/providers";

import type { SharedSessionContent } from "@/lib/agent/session-share";
import type { JoinedModelShare, OwnedModelShare } from "@/lib/sharing/model-shares";
import type { SharedCodeSession } from "@/lib/sharing/types";
import { putFullText } from "@/lib/chat/file-store";
import { markModelActive, type WaitStep } from "@/lib/chat/wait-status";
import { formatter } from "@/lib/i18n/core";
import { setLocalStates } from "@/lib/models/local-label";

import type { HeadlessWorkspace } from "./headless";
import { becomePage } from "./page/page";
import { applyChatEvent, type AccountActivityView, type AccountPageView, type ChatEvent, type AnywhereView, type ChatState, type DonateView, type CodeHooks, type CodeServers, type ModelSharesView, type RememberedView, type PairView, type PhonesView, type PluginView, type SkillsAll, type VoiceChoices } from "./protocol";
import type { VoiceTell } from "./voice-sound";
import { encodeWav } from "@/lib/voice/wav";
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
      return Response.json({
        data: [
          { id: "small-model", context_length: 32_000 },
          { id: "large-model", context_length: 128_000, vision: true },
          // The connections a request brings, as the server lists them.
          ...decodeDeviceConnections(new Headers(init.headers).get(PROVIDERS_HEADER))
            .filter((c) => c.kind === "custom" || c.kind === "openai")
            .flatMap((c) => c.models.map((m) => ({ id: externalModelId(c.id, m), context_length: c.context, provider: { id: c.id, label: c.label, ...(c.kind === "openai" && { kind: c.kind }) } }))),
        ],
      });
    case "/api/account":
      if (init.method === "PATCH" || init.method === "DELETE") return accountAsked(url, init);
      return Response.json(account());
    case "/api/account/activity":
      return Response.json({
        events: [
          { id: 2, at: PAIRED, action: "auth.login", ip: "192.0.2.1", device: "Safari on iOS", method: "totp", newDevice: true, byStaff: false },
          { id: 1, at: PAIRED, action: "something.new", ip: "", byStaff: true },
        ],
      });
    case "/api/account/export":
      return Response.json({ user: { email: "sam@example.test" } });
    case "/api/account/email":
    case "/api/account/email/confirm":
    case "/api/account/password":
    case "/api/account/2fa":
    case "/api/account/passkeys/k1":
    case "/api/account/sessions":
    case "/api/account/sessions/d2":
      return accountAsked(url, init);
    case "/api/providers":
      return Response.json({ connections: ACCOUNT_CONNECTIONS });
    case "/api/model-shares":
    case "/api/model-shares/members":
      if ((init.method ?? "GET") !== "GET") asked.push([init.method!, url, init.body ? JSON.parse(String(init.body)) : null]);
      return Response.json({ owned: OWNED, joined: JOINED });
    case "/api/account/computers":
      return Response.json({ computers: [{ id: "k2", name: "Office", platform: "linux", room: "abcdefghijklmnopqrstuw", key: "made-up", models: true, updatedAt: 0, online: true }, { id: "k3", name: "Off", platform: "linux", room: "r", key: "k", models: true, updatedAt: 0, online: false }] });
    case "/api/shared-sessions":
      if (init.method === "POST") {
        const { source, session } = JSON.parse(String(init.body)) as { source: string; session: SharedSessionContent };
        shared = { body: session, link: { id: "cs1", title: session.title, link: `made-up-${source}`, diffs: session.diffs, sessionUpdatedAt: session.updatedAt, status: "active", removedReason: "", createdAt: 0, updatedAt: 0 } };
        return Response.json(shared.link);
      }
      return Response.json({ items: shared ? [shared.link] : [] });
    case "/api/shared-sessions/cs1":
      if (init.method === "DELETE") return ((shared = null), Response.json({ ok: true }));
      return Response.json({ ...shared!.link, link: "made-up-new" });
    case "/api/title":
      return Response.json({ title: "A trip to the coast" });
    case "/api/memory":
      return Response.json({ ops: [] });
    case "/api/voice/realtime":
      calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return Response.json({ secret: "made-up-pass", model: "gpt-realtime" });
    case "/api/geo":
      asked.push(["GET", url, null]);
      return url.includes("lat=0") ? Response.json({ error: "Couldn't name that place." }, { status: 404 }) : Response.json({ location: "Berlin, Germany" });
    case "/api/chat":
      if (refuse) return Response.json({ error: refuse.error }, { status: refuse.status });
      return reply(init);
    default:
      return Response.json({ error: "Not here." }, { status: 404 });
  }
}

/** The account on the service: its password, and what it was asked to change. */
const PASSWORD = "made-up-password";
const TOTP_KEY = "MADEUPKEYMADEUPK";
const RECOVERY = ["made-upco-de01", "made-upco-de02"];
const profile = { name: "Sam", twoFactor: false, hasPassword: true };
const accountAsks: [string, string, unknown][] = [];
function account(): AccountDetails {
  const at = { createdAt: PAIRED, lastSeenAt: clock, expiresAt: 0 };
  const days = Array.from({ length: 30 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, "0")}`, requests: i % 7, promptTokens: 100, completionTokens: 50 }));
  return {
    user: { id: "u1", email: "sam@example.test", role: "user", staffRole: null, status: "active", passkeys: 1, google: true, emailVerified: false, createdAt: PAIRED, ...profile },
    sessions: [
      { ...at, id: "d2", lastSeenAt: clock - 7_200_000, ip: "", userAgent: "Mozilla/5.0 (iPhone) Safari/604", current: false },
      { ...at, id: "d1", ip: "192.0.2.1", userAgent: "NeuralGTR-Desktop/0.1.0 (Linux)", method: "password", current: true },
    ],
    usage: {
      today: 12, limit: 200, days, totals: { requests: 12_345, promptTokens: 2_000_000, completionTokens: 500_000 },
      allowance: { window: { usedMs: 30, limitMs: 100, resetsAt: null }, week: { usedMs: 100, limitMs: 100, resetsAt: clock + 7_200_000 } },
    } as unknown as AccountDetails["usage"],
    recoveryCodesLeft: 8,
    passkeys: [{ id: "k1", name: "Phone", createdAt: PAIRED, lastUsedAt: null, synced: true, backedUp: true }],
    googleLink: { email: "sam@mail.example", linkedAt: 0, lastUsedAt: null },
    passwordChangedAt: null,
    mail: true,
  };
}
/** Changes the account as the service does: nothing sensitive without the password. */
function accountAsked(url: string, init: RequestInit): Response {
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
  accountAsks.push([init.method!, url, body]);
  if ("password" in body || "current" in body) {
    if (!profile.hasPassword) return Response.json({ error: "Confirm it's you with Google first." }, { status: 403 });
    if ((body.password ?? body.current) !== PASSWORD) return Response.json({ error: "That password isn't right." }, { status: 401 });
  }
  if (body.name) profile.name = body.name;
  if (body.action === "setup") return Response.json({ secret: TOTP_KEY, uri: `otpauth://totp/made-up?secret=${TOTP_KEY}` });
  if (body.action === "enable" && body.code !== "123456") return Response.json({ error: "That code isn't right." }, { status: 400 });
  if (body.action === "enable" || body.action === "disable") profile.twoFactor = body.action === "enable";
  if (body.action === "enable" || body.action === "recovery") return Response.json({ recoveryCodes: RECOVERY });
  return Response.json({ ok: true, count: 1 });
}

const ACCOUNT_CONNECTIONS: AccountConnection[] = [
  { id: "c1", kind: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", keyHint: "1234", models: [] },
  { id: "c2", kind: "custom", label: "Office server", baseUrl: "https://models.example/v1", keyHint: null, models: ["qwen3.8-9b", "gpt-oss-20b"] },
] as unknown as AccountConnection[];
const OWNED: OwnedModelShare[] = [
  {
    id: "s1", name: "The team", connection: "c1", connectionLabel: "OpenAI", models: ["gpt-5"], perDay: 200, maxMembers: 20, token: "made-up-invite", createdAt: 0,
    members: [{ id: "u2", name: "Kim", email: "kim@example.test", addedAt: 0, usedToday: 12 }],
  },
];
const JOINED: JoinedModelShare[] = [{ id: "s2", name: "Family", owner: "Alex", models: ["a", "b"], perDay: 0, usedToday: 3 }];
/** The Code session's link on the service, and what was sent for it. */
let shared: { body: SharedSessionContent; link: SharedCodeSession } | null = null;
const SESSION = {
  id: "s1", projectId: "p1", workProjectId: "w1", title: "Fix it", mode: "ask", createdAt: 1, updatedAt: 7,
  items: [
    { kind: "user", id: "u1", text: "Look in /home/sam/shop/a.ts and /home/sam/wt/b.ts", at: 1 },
    { kind: "tool", id: "t1", callId: "c1", name: "edit_file", args: { path: "a.ts" }, status: "done", output: "", edit: { path: "a.ts", before: "one\n", after: "two\n" } },
  ],
};
/** What the service was asked to change about shares. */
const asked: [string, string, unknown][] = [];

/** The user's MCP servers: one of them a program, which is no connector and still has to stay. */
const mcp: { apps: boolean; servers: McpServerView[]; saved: McpServerInput[] } = {
  apps: false,
  servers: [{ name: "files", type: "stdio", command: "npx", args: ["files-server"], envKeys: ["FILES_KEY"], headerKeys: [] }],
  saved: [],
};
const TOKEN = "made-up-token";
let hooks: CodeHook[] = [{ event: "after_tool", tools: ["edit_file"], command: "npx eslint", timeout: 30 }];

const plugins: PluginInfo[] = [
  { id: "notes", scope: "user", name: "Notes", version: "1.2.0", description: "Keeps notes of a session.", dir: "/made-up/notes", approved: true, source: { kind: "npm", name: "@team/notes", version: "1.2.0", integrity: "sha512-made-up" }, adds: { hooks: ["turnEnd"], themes: [], buttons: [], commands: ["note", "notes"], panels: ["Notes"] }, slots: [{ slot: "panel", id: "notes", title: "Notes", file: "notes.html", place: "settings" }, { slot: "panel", id: "side", title: "Beside", file: "side.html", place: "inspector" }] },
  { id: "dusk", scope: "user", name: "Dusk", dir: "/made-up/dusk", approved: false, source: { kind: "git", url: "https://github.com/team/dusk.git", commit: "0123456789abcdef0123456789abcdef01234567", ref: "main" }, adds: { hooks: [], themes: ["Dusk"], buttons: [], commands: [], panels: [] } },
  { id: "broken", scope: "user", name: "broken", dir: "/made-up/broken", approved: false, error: "plugin.json isn't valid JSON." },
];
/** What connects to this computer. The times are far from any midnight, so they read the same everywhere. */
const PAIRED = Date.UTC(2026, 11, 20, 12);
const phone = { relay: "https://relay.example", createdAt: PAIRED, access: "steer" } as const;
const phones: ShownPhone[] = [
  { ...phone, id: "p1", name: "Phone", notifications: true },
  { ...phone, id: "p2", name: "Tablet", use: "models" },
  { ...phone, id: "p3", name: "Sam", use: "models", guest: { label: "Sam", perDay: 200 }, usedToday: 12 },
  { ...phone, id: "p4", name: "Kim", use: "models", guest: { label: "Kim", perDay: 0, until: Date.UTC(2025, 11, 20, 12) } },
];
let pairing = false;
const pairs: Record<string, unknown>[] = [];
const LINK = "https://relay.example/pair#made-up-code";

async function main(channel: string, arg: unknown): Promise<unknown> {
  const a = arg as { name?: string; value?: string | null };
  if (channel === "local-api:set" && (arg as { port?: number }).port === 80) throw new Error("Pick a port from 1024 to 65535.");
  if (channel === "local-api:set") api = { ...api, ...JSON.parse(JSON.stringify(arg)), state: { status: "on", port: api.port } };
  if (channel === "local-api:new-key") api = { ...api, key: `${API_KEY}-2` };
  if (channel.startsWith("local-api:")) return api;
  if (channel.startsWith("local-models:")) return localMain(channel, (arg ?? {}) as object);
  switch (channel) {
    case "voice:tell":
      return void sound.push(arg as VoiceTell);
    case "voice:system":
      if (mute) throw new Error("There is no voice on this computer.");
      spoken.push(arg as (typeof spoken)[number]);
      return tone;
    case "approvals:list":
      return allowed;
    case "approvals:forget":
      forgot = arg;
      allowed = { ...allowed, commands: [] };
      return allowed;
    case "code:managed-policy":
      return { policy, path: "/made-up/managed-policy.json" };
    case "code:plugins":
      if ((arg as { ask: boolean }).ask) plugins[1].approved = true;
      return { plugins };
    case "phone:list":
      return { phones, relay: "https://relay.example", keychain: true, listed: true, trust: "ask", account: "https://example.test" };
    case "phone:pair":
      pairs.push(arg as Record<string, unknown>);
      return { link: LINK, expiresAt: PAIRED };
    case "anywhere:get":
      return { on: true, awake: false, trust: "ask" };
    case "agent:command":
      if ((arg as { type: string }).type !== "browser.status") return void (pairing = (arg as { type: string }).type === "browser.pair");
      return { port: 4711, connected: [{ browser: "Chrome", version: "150" }], paired: 1, ...(pairing ? { pairing: { code: "123456", expires: PAIRED } } : {}) };
    case "agent:providers-get":
      return { keychain: true, providers: kept.providers, search: kept.search };
    case "agent:providers":
      Object.assign(kept, arg);
      return null;
    case "account:status":
      return { status: "signed-out", server: "https://example.test", error: null };
    case "chat:mcp-tools":
      return { servers: [] };
    case "code:custom":
      return { commands: [], skills: [{ name: "summarize", description: "In three lines", source: "user" }, { name: "deck", description: "", source: "user" }, { name: "ship", description: "", source: "project" }] };
    case "code:skill-get":
      return { name: a.name, description: "", source: "user", body: "1. Ask who it is for.", files: ["SKILL.md"] };
    case "agent:snapshot":
      return { sessions: { s1: SESSION } };
    case "code:projects":
      return [{ id: "p1", name: "shop", root: "/home/sam/shop", addedAt: 1 }, { id: "w1", name: "wt", root: "/home/sam/wt", addedAt: 3, worktreeOf: "p1" }, { id: "p2", name: "other", root: "/home/sam/other", addedAt: 2 }];
    case "code:hooks":
      return { user: hooks, userError: "It isn't valid JSON.", project: null };
    case "code:hooks-save-user":
      return (hooks = (arg as { hooks: CodeHook[] }).hooks);
    case "code:mcp-apps":
      return { on: (mcp.apps = (arg as { on?: boolean }).on ?? mcp.apps) };
    case "code:mcp-servers":
      return { user: mcp.servers, userError: null, project: null };
    case "code:mcp-save-user":
      if ((arg as { servers: McpServerInput[] }).servers.some((s) => s.name === "broken")) throw new Error("Couldn't save it.");
      mcp.saved = JSON.parse(JSON.stringify((arg as { servers: McpServerInput[] }).servers));
      return (mcp.servers = mcp.saved.map((s): McpServerView => {
        const was = mcp.servers.find((x) => x.name === s.name);
        return s.type === "http" ? { name: s.name, type: "http", url: s.url, envKeys: [], headerKeys: Object.keys(s.headers), signedIn: false, needsSignIn: s.name === "tracker", place: "device", ...was } : { name: s.name, type: "stdio", command: s.command, args: s.args, envKeys: Object.keys(s.env), headerKeys: [] };
      }));
    case "code:mcp-sign-in":
      if (a.name === "tracker") throw new Error("The server didn't answer.");
      mcp.servers = mcp.servers.map((s) => (s.name === a.name ? { ...s, signedIn: !(arg as { signOut: boolean }).signOut } : s));
      return true;
    case "code:mcp-place":
      throw new Error("Sign in to your account first.");
    default:
      throw new Error(`Not in this test: ${channel} ${a?.name ?? ""}`);
  }
}

/** A computer with no model yet, and what its main process does with one (desktop/src/local-models.ts). */
const GATEWAY_KEY = "made-up-gateway-key";
const fits = { level: "fits", need: 9e9, memory: 24 * 1024 ** 3, gpu: false, diskShort: false } as const;
const small: LocalModel = {
  id: "Qwen3.5-9B-Q4_K_M", name: "Qwen3.5 9B", path: "/models/Qwen3.5-9B-Q4_K_M.gguf", size: 5_680_000_000, managed: true, repo: "ggml-org/Qwen3.5-9B-GGUF", quant: "Q4_K_M",
  engine: "llama", fit: fits, context: 65_536, offered: true, jobs: ["chat"], drafts: "predicts", images: "get", running: null,
};
const top: Suggestion = {
  repo: "ggml-org/Qwen3.5-9B-GGUF", name: "Qwen3.5 9B", quant: "Q4_K_M", size: 5_680_000_000, fit: fits, recommended: true, top: true, rank: 60, added: "2026-11-20",
  score: { date: "2026-12-10", code: { passed: 9, of: 12 }, chat: { passed: 17, of: 18 } },
};
let local: LocalStatus = {
  server: "/app/llama-server",
  hardware: { platform: "linux", arch: "x64", memory: 32 * 1024 ** 3, cpus: 16, gpu: { name: "RTX 4090", vram: 24 * 1024 ** 3, unified: false }, freeDisk: 212e9 },
  gateway: { url: "http://127.0.0.1:41000/v1", key: GATEWAY_KEY },
  models: [],
  found: [{ id: "ollama:gemma4", name: "gemma4:12b", size: 7_600_000_000, app: "Ollama", engine: "llama", chats: true, fit: { ...fits, level: "tight" } }],
  mlx: { available: false, installed: false, outdated: false },
  engines: { offer: { engine: "cuda-13", gpu: "RTX 4090" }, using: null, failed: null, engines: [{ name: "cuda-13", gpu: "nvidia", size: 640_000_000, installed: false, outdated: false, devices: [] }] },
  cache: { gb: 0, size: 0 },
  settings: { idleMinutes: 15, context: 0, speakWith: null, speakVoice: null, listenWith: null, loadWhen: "message", loadIn: "both" },
  folder: { path: "/home/sam/models", custom: false },
  suggestions: [top],
  better: null,
  catalogUpdated: "2026-12-20",
  download: { status: "idle" },
};
const changed = (now: Partial<LocalStatus>) => {
  local = { ...local, ...now };
  listeners.get("local-models:changed")!(null);
};
const API_KEY = "ngtr-local-made-up-and-long-enough";
let api: ApiStatus = { state: { status: "off" }, on: false, port: 11435, key: API_KEY, origins: [], url: "http://127.0.0.1:11435/v1", keychain: true };
/** What the transcription model was given, and what it writes. */
let heard: unknown;
let says = " Buy sun cream. ";
/** What the window is told to do with sound, and what the computer's own voice said. */
const sound: VoiceTell[] = [];
/** Two seconds of a voice, as a WAV file. */
const tone = new Uint8Array(await encodeWav(Float32Array.from({ length: 32_000 }, (_, i) => Math.sin(i / 5) * 0.2), 16_000).arrayBuffer());
/** What our server was asked for realtime calls. */
const calls: Record<string, unknown>[] = [];
const spoken: { text: string; language?: string }[] = [];
let mute = false;
let importing: ImportView = { status: "idle" };
const imported = (now: ImportView) => listeners.get("local-models:import")!((importing = now));
let saved: unknown;
/** Ends the download that runs: what it got, or null when it failed or was cancelled. */
let downloaded: ((id: string | null) => void) | null = null;
let downloads = 0;
async function localMain(channel: string, a: { id?: string; on?: boolean; name?: string; query?: string }): Promise<unknown> {
  const set = (m: Partial<LocalModel>) => changed({ models: local.models.map((x) => (x.id === a.id ? { ...x, ...m } : x)) });
  switch (channel.replace("local-models:", "")) {
    case "speak": {
      const { text, voice } = a as { text: string; voice?: string };
      return new Uint8Array(Buffer.from(`${text} ${voice}`));
    }
    case "voices":
      return ["bella", "sam"];
    case "transcribe": {
      const { id, audio, language } = a as { id: string; audio: Uint8Array; language: string };
      heard = { id, audio: Buffer.from(audio).toString(), language };
      return says;
    }
    case "status":
      return local;
    case "settings":
      changed({ settings: { ...local.settings, ...a } });
      return local;
    case "install-engine":
      changed({ engines: { ...local.engines!, using: "cuda-13", engines: [{ ...local.engines!.engines[0], installed: true }] } });
      return local;
    case "download":
      downloads++;
      changed({ download: { status: "downloading", id: 1, label: "Qwen3.5 9B", quant: "Q4_K_M", done: 0, total: small.size } });
      return { id: await new Promise<string | null>((resolve) => (downloaded = resolve)), status: local };
    case "start":
      if (a.id === "broken") throw new Error("llama-server stopped: out of memory");
      set({ running: { ready: true } });
      return local;
    case "speed":
      set({ speed: { read: 2100, write: 74, at: "2026-12-22T10:00:00.000Z", engine: "cuda-13" } });
      return local;
    case "stop":
      set({ running: null });
      return local;
    case "set-fast":
      set({ slow: !a.on });
      return local;
    case "search":
      if (a.query === "down") throw new Error("Hugging Face answered 503");
      return [
        { repo: "bartowski/gemma-4-12b-it-GGUF", engine: "llama", downloads: 48_210, likes: 90, gated: false, params: 12.2e9, updated: "2026-12-01", size: 7_600_000_000, fit: fits },
        { repo: "someone/locked-GGUF", engine: "llama", downloads: 12, likes: 0, gated: true, params: null, updated: null, size: null, fit: null },
      ] satisfies SearchResult[];
    case "files":
      return { repo: "bartowski/gemma-4-12b-it-GGUF", engine: "llama", gated: false, pick: "a-Q4_K_M.gguf", quants: [{ quant: "Q4_K_M", file: "a-Q4_K_M.gguf", parts: 1, size: 7_600_000_000, fit: fits }, { quant: "F16", file: "a-F16-1.gguf", parts: 2, size: 24_400_000_000, fit: { ...fits, level: "too-big", need: 27e9 } }] } satisfies RepoFiles;
    case "import-status":
      return importing;
    case "import-check":
      imported({ status: "checked", source: "acme/Tiny-1B", remote: true, quant: "Q4_K_M", quants: ["Q4_K_M", "Q8_0", "F16"], uv: true, params: 1.2e9, download: 2_400_000_000, converted: 2_400_000_000, result: 800_000_000, disk: 5_600_000_000, fit: fits, diskShort: false });
      return importing;
    case "import-start":
      imported({ status: "working", source: "acme/Tiny-1B", quant: "Q4_K_M", step: "convert", progress: null });
      return importing;
    case "import-cancel":
      imported({ status: "failed", error: "converter-download", detail: "fetch failed" });
      return importing;
    case "custom-adapter":
      return { name: "tone.gguf", size: 40_000_000, token: "t1" };
    case "custom-open":
      return { name: "Pirate", base: null, wants: { name: "Gemma 4 12B", repo: "ggml-org/gemma-4-12b-it-GGUF", quant: "Q4_K_M" }, system: "Talk like a pirate.", options: { temperature: 0.9 }, adapter: null, scale: 1 };
    case "custom-save":
      saved = a;
      changed({ models: [...local.models, { ...small, id: "custom:tutor", name: "Tutor", repo: undefined, custom: { base: small.id, baseName: small.name, system: "Teach.", options: { topK: 40 }, adapter: { name: "tone.gguf", size: 40_000_000 }, scale: 0.8 } }] });
      return { id: "custom:tutor", status: local };
    case "decide":
      return [
        { type: "noul", noul: 0.93 },
        { type: "choice", choice: "Billing", probabilities: { Billing: 0.9, Shipping: 0.1 }, confidence: 0.9 },
        { type: "score", score: 1.4, legend: { 0: "Calm", 1: "Cross", 2: "Angry" }, probabilities: { 0: 0.1, 1: 0.4, 2: 0.5 }, confidence: 0.5 },
      ];
    default:
      throw new Error(`Not in this test: ${channel}`);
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

/** What is allowed without asking, and the organization's policy. */
let allowed = {
  commands: [{ command: "npm test", cwd: "/made-up/app", keys: true }],
  files: ["/made-up/app/notes.md"],
  folders: ["/made-up/docs"],
  tools: ["extra:open_url", "mcp:mcp__tracker__search"],
};
let policy: unknown = null;
let forgot: unknown = null;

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
/** Three of the makers' logos and of the connectors are enough to record: they are long, and in every state. */
const few = (s: ChatState): ChatState => ({ ...s, connectorDirectory: s.connectorDirectory.filter((c) => ["notion", "github", "context7"].includes(c.id)), makerTiles: Object.fromEntries(["Qwen", "Google", "DeepSeek"].map((m) => [m, s.makerTiles[m]])) });
/** Writes down what a client is told between two moments of the test; the clock moves on. */
function record(did: string): void {
  const state = few(JSON.parse(JSON.stringify(w.state())) as ChatState);
  // Told as one step, so how often the timer fired meanwhile doesn't show.
  let { seq } = before;
  const events = chatEvents(before, state).map((ev) => ({ ...ev, seq: ++seq }));
  before = { ...state, seq };
  recorded.push({ did, events, state: before });
  // What was really sent adds up to the same.
  expect(few(JSON.parse(JSON.stringify(folded)) as ChatState)).toEqual(state);
  clock += 60_000;
}

beforeAll(async () => {
  let n = 0;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
  // A provider's id is made of these, and it is in what is recorded.
  let drawn = 0;
  vi.spyOn(crypto, "getRandomValues").mockImplementation((into) => {
    if (into instanceof Uint8Array) into.forEach((_, i) => (into[i] = (drawn * 7 + i) % 256));
    drawn++;
    return into;
  });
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
  folded = emptyState();
  before = few(folded);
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
    expect(w.state().wait).toBeNull();
    const r = await send("Plan a day at the sea");
    expect(r.body.messages.at(-1)).toMatchObject({ role: "user" });
    await until(() => w.state().wait);
    // Our own servers, asleep until now.
    expect(w.state().wait!.steps.map((s) => s.title)).toEqual(["Connecting to the model…", "Starting the GPU…", "Loading the model…", "Still starting…"]);
    record("waiting");
    r.think("Weather first.");
    await until(() => last().reasoning === "Weather first.");
    expect(w.state().wait).toBeNull();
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
    // It answered a moment ago: nothing has to start.
    await until(() => w.state().wait);
    expect(w.state().wait!.steps.map((s) => s.title)).toEqual(["Working on it…", "Taking longer than usual…"]);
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

  it("gives a picture or a video the model made, and writes either to a file", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    await putFullText("media-picture", `data:image/png;base64,${png}`);
    await putFullText("media-video", "data:video/mp4;base64,AAAA");
    await answer({ type: "media", id: "media-picture" });
    expect(await w.command({ type: "media", id: "media-picture" })).toEqual({ name: "made.png", data: `data:image/png;base64,${png}` });
    expect(await w.command({ type: "media", id: "media-video" })).toEqual({ name: "made.mp4", data: "data:video/mp4;base64,AAAA" });
    expect(await w.command({ type: "media", id: "elsewhere" })).toBeNull();

    const folder = mkdtempSync(path.join(tmpdir(), "made-"));
    await w.command({ type: "media.save", id: "media-picture", path: path.join(folder, "a.png") });
    expect(readFileSync(path.join(folder, "a.png"), "base64")).toBe(png);
    await expect(w.command({ type: "media.save", id: "media-picture", path: "a.png" })).rejects.toThrow("path");
    rmSync(folder, { recursive: true });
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
    // Typing in it and asking for an edit right after: the model is given what was typed.
    void w.command({ type: "canvas.write", content: "# Packing\nTowel, hat", title: "The list" });
    const editing = next();
    const edited = w.command({ type: "canvas.edit", quick: "shorter" });
    const editor = await editing;
    expect(JSON.stringify(editor.body.messages)).toContain("Towel, hat");
    expect(JSON.stringify(editor.body.messages)).toContain("half as long");
    editor.say("```markdown\n# Packing\nHat\n```");
    editor.end();
    await edited;
    await idle();
    expect(w.state().canvas).toEqual({ title: "The list", language: "markdown", content: "# Packing\nHat", open: true, versions: 1, file: "the-list.md", quick: ["grammar", "shorter", "longer", "simpler"] });
    await w.command({ type: "canvas.undo" });
    expect(w.state().canvas).toMatchObject({ content: "# Packing\nTowel, hat", versions: 0 });
    expect(w.state().chats[first]).toMatchObject({ title: "The sea", pinned: true, projectId: project });
    expect(await answer({ type: "search", query: "tides" })).toMatchObject([{ id: first, snippet: { match: "tides" } }]);
    await answer({ type: "search", query: "sea" });
    await answer({ type: "export", id: first });
    const { text } = (await w.command({ type: "backup" })) as { text: string };
    expect(await answer({ type: "backup.add", text })).toMatchObject({ added: 0 });
    // What the project's page shows: the last words of its chats, and "3 days ago" as the page writes it.
    expect(w.state().chats[first].last).toBe(w.state().messages.findLast((m) => m.content.trim())!.content.replace(/\s+/g, " ").trim().slice(0, 200));
    const now = new Date();
    for (const [unit, n, ms] of [["minute", 5, 60_000], ["hour", 23, 3_600_000], ["day", 1, 86_400_000], ["week", 3, 604_800_000]] as const) {
      expect(w.state().ago[unit][n]).toBe(formatter("en").relativeTime(new Date(now.getTime() - n * ms), now));
    }
    await w.command({ type: "project.save", id: project, icon: "book", color: "blue", description: " By the sea " });
    await w.command({ type: "project.code.link", id: project, computer: "m1", computerName: "Desk", project: "w1", name: "shop" });
    const [made] = w.state().projects;
    expect(made).toMatchObject({ name: "Holiday", icon: "book", color: "blue", description: "By the sea", instructions: "Be brief.", code: [{ computer: "m1", name: "shop" }] });
    record("organized");
    await w.command({ type: "project.save", id: project, icon: null, color: null, description: "" });
    await w.command({ type: "project.code.unlink", id: project, computer: "m1" });
    for (const gone of ["icon", "color", "description", "code"] as const) expect(w.state().projects[0][gone]).toBeUndefined();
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

  it("keeps a chosen model whose provider isn't listed, and says it can't be reached", async () => {
    const before = w.state().settings.model;
    const away = "ext:work0001:claude-x";
    await w.command({ type: "model", id: away });
    await w.command({ type: "models.refresh" });
    expect(w.state().settings.model).toBe(away);
    expect(w.state().modelNames[away]).toMatchObject({ title: expect.stringMatching(/claude/i), place: "missing" });
    await w.command({ type: "model", id: before });
    expect(w.state().modelNames[away]).toBeUndefined();
  });

  it("refuses what isn't a command, a setting or an open chat, in words", async () => {
    await expect(w.command({ type: "constructor" })).rejects.toThrow("can't do that");
    await expect(w.command({ type: "settings", change: { temperature: "hot" } })).rejects.toThrow("Not a setting: temperature");
    await expect(w.command({ type: "settings", change: { __proto__x: 1 } })).rejects.toThrow("Not a setting");
    await expect(w.command({ type: "send", text: "x", chat: "another" })).rejects.toThrow("Another chat");
    await expect(w.command({ type: "open", id: "gone" })).rejects.toThrow("isn't there");
    // Said as sent, a report nobody got would be believed.
    const id = w.state().open ?? "";
    await expect(w.command({ type: "share.report", id, reason: "boring", details: "" })).rejects.toThrow("reason");
    await expect(w.command({ type: "share.report", id, reason: "spam", details: "" })).rejects.toThrow("can't be reported");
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

  it("answers a question beside a Code session", async () => {
    await w.command({ type: "side.open", session: "s1", model: "small-model", quote: "total = 1", question: "What is this?" });
    const n = replies.length;
    await until(() => replies.length > n || replies.at(-1)?.body.messages.at(-1)?.content === "> total = 1\n\nWhat is this?");
    const asked = replies.at(-1)!;
    // The session goes along, and nothing is offered to call.
    expect(asked.body.messages.length).toBeGreaterThan(2);
    expect(asked.body).not.toHaveProperty("tools");
    asked.say("A sum.");
    await until(() => w.state().side?.answer);
    record("side answer");
    asked.end();
    await until(() => w.state().side?.status === "answered");
    expect(w.state().side).toMatchObject({ session: "s1", question: "What is this?", answer: "A sum.", stopped: false, message: "> total = 1\n\nWhat is this?" });
    await w.command({ type: "side.again" });
    expect(w.state().side).toMatchObject({ status: "open", quote: "total = 1", question: "" });
    await w.command({ type: "side.close" });
    expect(w.state().side).toBeNull();
    record("side closed");
  });

  it("hands a chat's task over to Code", async () => {
    const id = w.state().open!;
    await w.command({ type: "handoff.open", id });
    await until(() => w.state().handoff?.projects);
    expect(w.state().handoff).toMatchObject({ via: "menu", project: null, include: true, busy: false, error: null, projects: [{ name: "other" }, { name: "shop" }] });
    // Nothing starts without a project.
    expect(await w.command({ type: "handoff.start", goal: "Write it down" })).toBeNull();
    await w.command({ type: "handoff.project", id: "p1" });
    record("handoff");
    const go = (await answer({ type: "handoff.start", goal: "Write it down" })) as { project: string; text: string };
    expect(go.project).toBe("p1");
    expect(go.text).toMatch(/^Write it down\n\nContext from the chat/);
    expect(w.state().handoff).toBeNull();
    await w.command({ type: "handoff.open", id });
    await w.command({ type: "handoff.cancel" });
    expect(w.state().handoff).toBeNull();
    record("handoff closed");
  });

  it("tells quotes from the user's own words, and which messages are long", async () => {
    const r = await send("> Tides are slow\n\nWhy?");
    expect(w.state().messages.at(-2)).toMatchObject({ quoted: [{ quote: true, text: "Tides are slow" }, { quote: false, text: "Why?" }] });
    expect(w.state().messages.at(-2)!.long).toBeUndefined();
    r.say("The moon is far.");
    r.end();
    await idle();
    // A quote alone asks about it, as from the page's box; a long message shows its beginning only.
    const again = await send(`> The moon is far.${"\n> and slow".repeat(20)}`);
    expect(w.state().messages.at(-2)).toMatchObject({ long: true, quoted: [{ quote: true }, { quote: false, text: "Explain this part." }] });
    again.say("Because.");
    again.end();
    await idle();
    record("quotes");
  });

  it("keeps documents, searches them for a chat, and passes them on as a file", async () => {
    const { id } = (await w.command({ type: "knowledge.create", name: "Manuals" })) as { id: string };
    const file = { id: "doc1", name: "kettle.txt", size: 40, kind: "text", text: "The kettle descales with citric acid.", truncated: false };
    await w.command({ type: "knowledge.files.add", id, files: [file] });
    expect(w.state().knowledge).toMatchObject({ error: null, bases: [{ name: "Manuals", sources: [{ name: "kettle.txt", chars: 37 }] }] });
    await w.command({ type: "new" });
    await w.command({ type: "knowledge.use", id: w.state().open, bases: [id] });
    expect(w.state().meter.bases).toEqual(["Manuals"]);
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
    // Its key is in the setup file only when it is asked for.
    const folder = mkdtempSync(path.join(tmpdir(), "ngtr-setup-"));
    const file = path.join(folder, "neuralgtr-models.json");
    expect(await w.command({ type: "models.setup.export", keys: false, path: file })).toBeNull();
    const text = readFileSync(file, "utf8");
    expect(text).toContain("Mine");
    expect(text).not.toContain(KEY);
    expect(await w.command({ type: "models.setup.export", keys: true, path: file })).toBeNull();
    expect(readFileSync(file, "utf8")).toContain(KEY);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(file, text);
    await expect(w.command({ type: "models.setup.export", keys: true, path: "models.json" })).rejects.toThrow("path");
    await w.command({ type: "provider.remove", id: list.connections[0].id, where: "device" });
    expect(await w.command({ type: "models.setup.import", path: file })).toBe("Imported 1 provider and 0 model settings. 1 needs a key: edit to add it.");
    expect(await w.command({ type: "models.setup.import", path: file })).toBe("Imported 0 providers and 0 model settings.");
    writeFileSync(file, "{}");
    await expect(w.command({ type: "models.setup.import", path: file })).rejects.toThrow("setup file");
    rmSync(folder, { recursive: true });
    expect(await w.command({ type: "models.extra.check", text: '{"seed": 7}' })).toBeNull();
    expect(await w.command({ type: "models.extra.check", text: "[7]" })).toContain("JSON object");
    await w.command({ type: "provider.remove", id: list.connections[0].id, where: "device" });
    expect(await w.command({ type: "providers" })).toMatchObject({ connections: [] });
  });

  it("asks once where chats run, and starts a model on this computer in one click", async () => {
    expect(w.state().welcome).toEqual({ pick: { kind: "get", name: "Qwen3.5 9B", size: expect.any(Number) }, missing: null, working: false, error: null });
    record("the first start");
    // Pressed twice before anything was drawn again: one download.
    const before = downloads;
    await Promise.all([w.command({ type: "welcome.local" }), w.command({ type: "welcome.local" })]);
    await until(() => downloaded);
    expect(downloads).toBe(before + 1);
    expect(w.state().welcome).toMatchObject({ working: true });
    // Cancelled: the question is still there.
    changed({ download: { status: "idle" } });
    downloaded!(null);
    await until(() => w.state().welcome?.working === false);
    downloaded = null;
    await w.command({ type: "welcome.close" });
    expect(w.state().welcome).toBeNull();
    record("where chats run is settled");
  });

  it("gives one tip at a time, and never one that was seen", async () => {
    const available = ["attach", "settings"];
    expect(await w.command({ type: "tip.next", available: [], typing: true })).toBeNull();
    const tip = (await answer({ type: "tip.next", available, typing: true })) as { id: string };
    expect(tip.id).toBe("attach");
    await w.command({ type: "tip.seen", id: "attach" });
    expect(w.state().settings.tipsSeen).toEqual(["attach"]);
    // A quiet spell first.
    expect(await w.command({ type: "tip.next", available, typing: true })).toBeNull();
    await w.command({ type: "tip.skip" });
    expect(w.state().settings.tips).toBe(false);
    await expect(w.command({ type: "tip.seen", id: "moon" })).rejects.toThrow("id");
  });

  it("sets up the best model for this computer, step by step, and picks it for the chat", async () => {
    expect(w.state().localSetup.plan).toMatchObject({ kind: "first", engine: "cuda-13", model: { name: "Qwen3.5 9B" } });
    await w.command({ type: "local.setup", do: "start" });
    await until(() => downloaded);
    local = { ...local, download: { ...local.download, done: 2_100_000_000 } as DownloadState };
    listeners.get("local-models:progress")!(local.download);
    await until(() => (w.state().localDownload as { done?: number }).done === 2_100_000_000 && w.state().localSetup.state.status === "working");
    expect(w.state()).toMatchObject({ localDownload: { done: 2_100_000_000, maker: "Qwen" }, localSetup: { state: { step: "download" } } });
    record("a model on its way");
    changed({ download: { status: "idle" }, models: [small], suggestions: [] });
    downloaded!(small.id);
    await until(() => w.state().localSetup.state.status === "done");
    expect(w.state().localSetup.state).toMatchObject({ speed: { read: 2100, write: 74 } });
    await until(() => w.state().settings.model.includes(small.id));
    expect(w.state().local?.models).toMatchObject([{ maker: "Qwen", running: { ready: true } }]);
    record("a model of its own");
    await w.command({ type: "local.setup", do: "close" });
    expect(w.state().localSetup.state.status).toBe("idle");
  });

  it("changes a model on this computer, and says what went wrong", async () => {
    await w.command({ type: "local.fast", id: small.id, on: false });
    await until(() => w.state().local?.models[0].slow);
    await w.command({ type: "local.stop", id: small.id });
    await until(() => !w.state().local?.models[0].running);
    await expect(w.command({ type: "local.start", id: "broken" })).rejects.toThrow("out of memory");
    downloaded = null;
    const cancelled = w.command({ type: "local.link", url: "https://huggingface.co/x/y/resolve/main/z.gguf" });
    await until(() => downloaded);
    downloaded!(null);
    expect(await cancelled).toEqual({ got: false });
    changed({ download: { status: "failed", id: 1, label: "z", error: "Not enough disk space." } });
    await until(() => w.state().localDownload.status === "failed");
    record("a download that failed");
  });

  it("makes a model of one's own, on one that is here", async () => {
    expect(await answer({ type: "local.custom.open" })).toMatchObject({ name: "Pirate", base: null });
    expect(await answer({ type: "local.custom.adapter" })).toMatchObject({ token: "t1" });
    const model = { name: "Tutor", base: small.id, system: "Teach.", options: { topK: 40 }, scale: 0.8, adapter: "t1" };
    await w.command({ type: "local.custom.save", model });
    expect(saved).toEqual(model);
    await until(() => w.state().local?.models.some((m) => m.custom));
    record("a model of one's own on it");
    expect(await answer({ type: "local.decide", id: "judge", state: "I was charged twice.", questions: [{ type: "noul", ask: "Refund?", options: [] }] })).toHaveLength(3);

    // One that speaks and one that listens.
    expect(Buffer.from((await w.command({ type: "local.speak", id: "voice", text: "Hello.", voice: "bella" })) as Uint8Array).toString()).toBe("Hello. bella");
    expect(await answer({ type: "local.voices", id: "voice" })).toEqual(["bella", "sam"]);
    expect(await answer({ type: "local.transcribe", id: "ears", audio: Buffer.from("a sound").toString("base64") })).toBe(says);
    expect(heard).toMatchObject({ id: "ears", audio: "a sound" });
  });

  it("imports weights, step by step", async () => {
    await w.command({ type: "local.import", do: "check", repo: "acme/Tiny-1B" });
    await until(() => w.state().localImport.status === "checked");
    record("weights that were checked");
    await w.command({ type: "local.import", do: "start" });
    await until(() => w.state().localImport.status === "working");
    record("weights being converted");
    await w.command({ type: "local.import", do: "cancel" });
    await until(() => w.state().localImport.status === "failed");
    record("an import that failed");
    await expect(w.command({ type: "local.import", do: "check" })).rejects.toThrow("repo");
  });

  it("turns the local API on, and says its key only when it is asked for", async () => {
    await w.command({ type: "local.api", change: { on: true } });
    await until(() => w.state().localApi?.on);
    expect(w.state().localApi).toMatchObject({ masked: { key: `${API_KEY.slice(0, 15)}${"•".repeat(16)}` }, picker: "ngtr launch" });
    expect(w.state().localApi?.tools.find((x) => x.id === "openclaw")?.command).toBe('ngtr launch openclaw -- "what to do"');
    record("the local API on");
    await expect(w.command({ type: "local.api", change: { port: 80 } })).rejects.toThrow("1024");
    expect(await w.command({ type: "local.api.key" })).toMatchObject({ key: API_KEY, openai: `OPENAI_BASE_URL=${api.url}\nOPENAI_API_KEY=${API_KEY}` });
    await w.command({ type: "local.api.newKey" });
    expect(await w.command({ type: "local.api.key" })).toMatchObject({ key: `${API_KEY}-2` });
    expect(JSON.stringify([w.state(), folded, recorded])).not.toContain(API_KEY);
  });

  it("connects, signs in and removes connectors, and keeps their tokens in the host", async () => {
    const names = () => w.state().connectors.servers?.map((s) => s.name);
    const idle = () => until(() => w.state().connectors.state.status !== "working");
    expect(names()).toBeUndefined();
    await w.command({ type: "connectors.connect", id: "notion" });
    expect(mcp.saved, "nothing is saved over a list that wasn't read").toEqual([]);
    await w.command({ type: "connectors.load" });
    expect(names()).toEqual([]);
    await w.command({ type: "settings", change: { mcpInChats: false } });
    await w.command({ type: "connectors.connect", id: "notion" });
    await until(() => w.state().connectors.servers?.[0]?.signedIn);
    await idle();
    expect(w.state().settings.mcpInChats, "connecting is asking to use it").toBe(true);
    await w.command({ type: "connectors.connect", id: "github", token: TOKEN });
    await until(() => names()?.length === 2);
    await idle();
    expect(mcp.saved).toEqual([
      { name: "files", type: "stdio", command: "npx", args: ["files-server"], env: { FILES_KEY: null } },
      { name: "notion", type: "http", url: "https://mcp.notion.com/mcp", headers: {} },
      { name: "github", type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: `Bearer ${TOKEN}` } },
    ]);
    await w.command({ type: "connectors.connect", name: "tracker", url: `https://tracker.example/mcp?key=${TOKEN}`, headers: `X-Key: ${TOKEN}\nX-Bare` });
    await until(() => names()?.length === 3);
    await idle();
    expect(mcp.saved.at(-1)).toMatchObject({ headers: { "X-Key": TOKEN } });
    await w.command({ type: "connectors.apps", on: true });
    record("three connectors");
    await expect(w.command({ type: "connectors.signIn", name: "tracker" })).rejects.toThrow("The server didn't answer.");
    await w.command({ type: "connectors.place", name: "notion", place: "account" });
    expect(w.state().connectors).toMatchObject({ placing: null, placeError: "Sign in to your account first." });
    await w.command({ type: "connectors.remove", name: "notion" });
    await until(() => names()?.length === 2);
    await idle();
    await w.command({ type: "connectors.connect", name: "broken", url: "https://broken.example/mcp" });
    await until(() => w.state().connectors.state.status === "failed");
    expect(w.state().connectors.state).toMatchObject({ name: "broken", error: "Couldn't save it." });
    record("a connector that failed");
    await w.command({ type: "connectors.dismiss" });
    expect(w.state().connectors.state.status).toBe("idle");
    await expect(w.command({ type: "connectors.connect", id: "github" })).rejects.toThrow("token");
    await expect(w.command({ type: "connectors.connect", id: "nobody" })).rejects.toThrow("id");
    expect(JSON.stringify([w.state(), folded, recorded])).not.toContain(TOKEN);
  });

  it("changes Code's settings, its rules, hooks and MCP servers", async () => {
    const start = w.state().code;
    await w.command({ type: "code.set", change: { maxSteps: 4000, subagents: false, limits: { sessionCost: 2.5 } } });
    expect(w.state().code.settings).toMatchObject({ maxSteps: 300, subagents: false, limits: { turnTokens: 0, sessionCost: 2.5 } });
    await w.command({ type: "code.rule", effect: "deny", target: "git push *" });
    await w.command({ type: "code.rule", effect: "allow", target: "npm test" });
    await w.command({ type: "code.rule", effect: "deny", target: "git push *" });
    expect(w.state().code.rules.map((r) => r.rule), "one that is there moves to the end").toEqual(["allow command(npm test)", "deny command(git push *)"]);
    await expect(w.command({ type: "code.rule", effect: "allow", target: "*" })).rejects.toThrow("A rule is a");
    record("Code's settings");
    await w.command({ type: "code.rule.remove", rule: "allow command(npm test)" });
    expect(w.state().code.rules).toHaveLength(1);
    await w.command({ type: "code.reset" });
    expect(w.state().code).toEqual(start);

    const h = (await answer({ type: "code.hooks" })) as CodeHooks;
    expect(h).toMatchObject({ rows: [{ event: "after_tool", tools: "edit_file", command: "npx eslint", timeout: "30" }], error: "~/.neuralgtr/hooks.json: It isn't valid JSON. Saving here replaces it." });
    const back = await w.command({ type: "code.hooks.save", rows: [...h.rows, { event: "turn_end", tools: "x", command: " npm test ", timeout: "" }, { event: "turn_end", command: " " }] });
    expect(hooks.at(-1)).toEqual({ event: "turn_end", command: "npm test" });
    expect((back as CodeHooks).rows).toHaveLength(2);

    const m = (await answer({ type: "code.mcp" })) as CodeServers;
    expect(m.rows[0]).toEqual({ name: "files", type: "stdio", command: "npx", args: "files-server", url: "", secrets: "FILES_KEY" });
    const more = { name: "docs", type: "http", command: "", args: "", url: " https://docs.example/mcp ", secrets: `X-Key: ${TOKEN}` };
    const saved = (await w.command({ type: "code.mcp.save", rows: [...m.rows, more, { ...more, name: " " }] })) as CodeServers;
    expect(mcp.saved.find((s) => s.name === "files")).toMatchObject({ args: ["files-server"], env: { FILES_KEY: null } });
    expect(mcp.saved.find((s) => s.name === "docs")).toMatchObject({ url: "https://docs.example/mcp", headers: { "X-Key": TOKEN } });
    expect(saved.remote.at(-1)).toMatchObject({ name: "docs", url: "https://docs.example/mcp" });
    expect(saved.rows.find((r) => r.name === "docs")?.secrets, "a value is never given back").toBe("X-Key");
    await expect(w.command({ type: "code.mcp.save", rows: [{ name: "x", type: "ftp" }] })).rejects.toThrow("type");
  });

  it("says how to donate", async () => {
    const ways = (await w.command({ type: "donate" })) as DonateView;
    answers.push({ type: "donate", answer: { ...ways, binance: { username: "made-up", email: "made-up@example.test" } } });
    expect(ways).toMatchObject({ network: "BNB Smart Chain (BEP20)", coins: [{ coin: "USDT" }, { coin: "BTC" }, { coin: "SOL" }, { coin: "ETH" }] });
  });

  it("shows what is allowed without asking, takes one back, and says what an organization's policy fixes", async () => {
    const all = (await answer({ type: "approvals" })) as RememberedView[];
    expect(all.map((a) => a.label)).toEqual([
      "Run npm test in /made-up/app (with your keys)",
      "Write /made-up/app/notes.md",
      "Read files in /made-up/docs",
      "Open links in your browser",
      "search on tracker",
    ]);
    const left = (await w.command({ type: "approvals.forget", kind: all[0].kind, value: all[0].value })) as RememberedView[];
    expect(left).toHaveLength(4);
    expect(forgot).toEqual({ kind: "commands", value: { command: "npm test", cwd: "/made-up/app" } });
    await expect(w.command({ type: "approvals.forget", kind: "everything", value: "/" })).rejects.toThrow("kind");

    expect(await w.command({ type: "policy" })).toBeNull();
    policy = { commands: { allow: [], deny: ["rm *"] }, modes: ["plan", "ask"], sandbox: "required", tools: { deny: [] }, rules: [], providers: { allow: [], endpoints: null } };
    expect(await answer({ type: "policy" })).toEqual({
      path: "/made-up/managed-policy.json",
      lines: ["Permission modes: plan, ask", "The command sandbox is always on", "Blocked commands: rm *", "Providers: none"],
      unreadable: false,
    });
    // One that can't be read turns everything off, and says why.
    policy = { commands: "all" };
    expect(await w.command({ type: "policy" })).toMatchObject({ lines: [expect.stringMatching(/\S/)], unreadable: true });
    policy = null;
  });

  it("offers only the providers an organization allows, and says which connection isn't used", async () => {
    await w.command({ type: "provider.save", kind: "openai", label: "Mine", baseUrl: "https://api.openai.com/v1", key: KEY, models: "", headers: "", where: "device" });
    const list = async () => {
      const { kinds, connections } = (await w.command({ type: "providers" })) as { kinds: { kind: string }[]; connections: { id: string; label: string; refused?: string }[] };
      return { kinds: kinds.map((k) => k.kind), mine: connections.find((c) => c.label === "Mine")! };
    };
    expect((await list()).mine).not.toHaveProperty("refused");
    policy = { commands: { allow: [], deny: [] }, modes: null, sandbox: null, tools: { deny: [] }, rules: [], providers: { allow: ["anthropic"], endpoints: null } };
    const { kinds, mine } = await list();
    expect(kinds).toEqual(["anthropic"]);
    expect(mine.refused).toBe("Your organization's policy doesn't allow Mine. It isn't used.");
    policy = null;
    await w.command({ type: "provider.remove", id: mine.id, where: "device" });
  });

  it("tells what connects to this computer: plugins, the browser, phones and Local Anywhere", async () => {
    const before = (await answer({ type: "code.plugins" })) as PluginView[];
    expect(before.map((p) => [p.on, p.source, p.error])).toEqual([[true, "npm", null], [false, "git", null], [false, null, "plugin.json isn't valid JSON."]]);
    expect(before[0]).toMatchObject({ adds: "Adds: 1 hook (turnEnd), commands /note, /notes, panel Notes", from: "From npm: @team/notes 1.2.0" });
    expect(before.map((p) => p.panels)).toEqual([[{ id: "notes", title: "Notes" }], [], []]);
    expect(before[1].from).toBe("From Git: github.com/team/dusk at 0123456 (main)");
    expect((await w.command({ type: "code.plugins", ask: true }) as PluginView[])[1].on).toBe(true);
    // Turned on, its theme is on offer and can be worn; turned off, it is gone from both.
    plugins[1].themes = [{ id: "deep", name: "Deep dusk", base: "dark", colors: { background: "#112233" } }];
    await w.command({ type: "code.plugins" });
    expect(w.state().themes.at(-1)).toEqual({ id: "dusk/deep", name: "Deep dusk", base: "dark", colors: { background: "#112233" } });
    await w.command({ type: "look", look: "dusk/deep" });
    expect(w.state().look.look).toBe("dusk/deep");
    record("plugin theme");
    await expect(w.command({ type: "look", look: "dusk/none" })).rejects.toThrow("look");
    [plugins[1].approved, plugins[1].themes] = [false, undefined];
    await w.command({ type: "code.plugins" });
    expect(w.state().look.look).toBeNull();
    expect(w.state().themes.some((t) => t.name)).toBe(false);
    record("plugin off");

    expect(await w.command({ type: "code.browser" })).toMatchObject({ code: null, paired: true, failed: false });
    expect(await answer({ type: "code.browser", pair: true })).toMatchObject({ code: "123456", summary: expect.stringContaining("Chrome 150") });
    expect(await w.command({ type: "code.browser", pair: false })).toMatchObject({ code: null });

    const paired = (await answer({ type: "code.phones" })) as PhonesView;
    expect(paired).toMatchObject({ account: "example.test", trust: "ask", phones: [{ id: "p1", access: "steer" }] });
    expect(paired.phones[0].line).toMatch(/^Through relay\.example · paired .* · notifications on$/);

    const now = (await answer({ type: "anywhere" })) as AnywhereView;
    expect(now).toMatchObject({ on: true, account: true, relay: "https://example.test", devices: [{ id: "p2" }], lengths: [1, 7, 30, 0] });
    expect(now.guests.map((g) => [g.line.split(" · ")[0], g.ended])).toEqual([["12 of 200 today", false], ["0 requests today", true]]);
  });

  it("makes a pairing link with its code, for Code, the user's own devices and a guest", async () => {
    const made = (await answer({ type: "pair", relay: "https://relay.example", access: "watch" })) as PairView;
    expect(made.link).toBe(LINK);
    expect(made.code.every((r) => r.length === made.code.length && /^[01]+$/.test(r))).toBe(true);
    expect(made.code[2].slice(0, 9), "a corner, inside the light edge").toBe("001111111");
    await w.command({ type: "pair", relay: "https://relay.example" });
    await w.command({ type: "pair", relay: "https://relay.example", guest: { label: " Sam ", perDay: 5, days: 0 } });
    await w.command({ type: "pair", relay: "https://relay.example", guest: { label: "Sam", perDay: 5, days: 7 } });
    expect(pairs).toEqual([
      { relay: "https://relay.example", access: "watch" },
      { relay: "https://relay.example", use: "models" },
      { relay: "https://relay.example", use: "models", guest: { label: "Sam", perDay: 5 } },
      { relay: "https://relay.example", use: "models", guest: { label: "Sam", perDay: 5, until: expect.any(Number) } },
    ]);
    await expect(w.command({ type: "pair", relay: "https://relay.example", access: "root" })).rejects.toThrow("access");
    await expect(w.command({ type: "pair", relay: "https://relay.example", guest: { label: "Sam", perDay: 5, days: 9000 } })).rejects.toThrow("days");
  });

  it("says what Settings → Voice offers", async () => {
    const v = (await answer({ type: "voice.choices" })) as VoiceChoices;
    expect(v.voices[0]).toEqual({ id: "marin", name: "Marin" });
    expect(v.languages.slice(0, 3).map((l) => l.name)).toEqual(["Auto-detect", "English", "Turkish"]);
  });

  it("turns a recording into words with the model picked for it, and says what is missing without one", async () => {
    await expect(w.command({ type: "voice.ready" })).rejects.toThrow("Settings → Models → On this computer");
    changed({ settings: { ...local.settings, listenWith: "whisper-small" } });
    expect(await w.command({ type: "voice.ready" })).toBeNull();
    const wav = Buffer.from("RIFF made-up").toString("base64");
    expect(await answer({ type: "voice.transcribe", audio: wav })).toBe("Buy sun cream.");
    expect(heard).toEqual({ id: "whisper-small", audio: "RIFF made-up", language: "auto" });
    // What a model writes for noise isn't words.
    says = "[BLANK_AUDIO]";
    expect(await w.command({ type: "voice.transcribe", audio: wav })).toBe("");
    await expect(w.command({ type: "voice.transcribe" })).rejects.toThrow("audio");
    changed({ settings: { ...local.settings, listenWith: null } });
  });

  it("gets a recommended model for the voice and uses it, and no other", async () => {
    const before = local;
    const get = async (job: string, repo: string, id: string | null) => {
      downloaded = null;
      const got = w.command({ type: "voice.get", job, repo });
      await until(() => downloaded);
      const model = { ...small, id: id ?? "", repo };
      changed({ download: { status: "idle" }, ...(id ? { models: [...local.models, model] } : {}) });
      downloaded!(id);
      await got;
    };
    const kokoro = "ggml-org/Kokoro-82M-GGUF";
    await get("listen", "ggml-org/Qwen3-ASR-0.6B-GGUF", null);
    expect(local.settings.listenWith).toBeNull();
    await get("listen", "ggml-org/Qwen3-ASR-0.6B-GGUF", "asr");
    expect(await w.command({ type: "voice.ready" })).toBeNull();
    await get("speak", kokoro, "kokoro");
    expect(local.settings).toMatchObject({ listenWith: "asr", speakWith: "kokoro" });
    downloaded = null;
    await expect(w.command({ type: "voice.get", job: "listen", repo: kokoro })).rejects.toThrow("repo");
    await expect(w.command({ type: "voice.get", job: "speak", repo: "someone/else-GGUF" })).rejects.toThrow("repo");
    await expect(w.command({ type: "voice.get", job: "chat", repo: kokoro })).rejects.toThrow("job");
    expect(downloaded).toBeNull();

    // Kokoro reads English only: anything else is left to the computer's own voice.
    const read = async (reply: string) => {
      spoken.length = 0;
      const pieces = (await w.command({ type: "voice.sentences", text: reply })) as string[];
      for (const text of pieces) await w.command({ type: "voice.speak", text });
      return spoken.map((s) => s.text);
    };
    expect(await read("The tide is high at noon.")).toEqual([]);
    expect(await read("Die Flut ist mittags am höchsten.")).toEqual(["Die Flut ist mittags am höchsten."]);
    changed(before);
  });

  it("makes a Code session's link from its stripped copy, sends it again, replaces and deletes it", async () => {
    expect(await w.command({ type: "session-link", id: "s1" })).toBeNull();
    const made = await answer({ type: "session-link.share", id: "s1", diffs: true });
    expect(made).toEqual({ id: "cs1", url: "https://example.test/share/made-up-s1", diffs: true, sessionUpdatedAt: 7, removed: null });
    const sent = JSON.stringify(shared!.body);
    expect(sent).toContain("Look in <project>/a.ts and <project>/b.ts");
    expect(sent).not.toContain("/home/sam");
    expect(shared!.body.changes.t1[0].diff).toContain("+two");
    // Without the changed lines only which files changed goes.
    await w.command({ type: "session-link.share", id: "s1", diffs: false });
    expect(shared!.body.changes.t1).toEqual([{ path: "a.ts", added: 1, removed: 1 }]);
    expect(await w.command({ type: "session-link", id: "s1" })).toMatchObject({ diffs: false });
    expect(await w.command({ type: "session-link.new", link: "cs1" })).toMatchObject({ url: "https://example.test/share/made-up-new" });
    shared!.link = { ...shared!.link, status: "removed", link: null };
    expect(await w.command({ type: "session-link", id: "s1" })).toMatchObject({ url: null, removed: "none" });
    expect(await w.command({ type: "session-link.delete", link: "cs1" })).toBeNull();
    expect(shared).toBeNull();
    // Nothing goes without a choice about the changed lines, or for a session there isn't.
    await expect(w.command({ type: "session-link.share", id: "s1" })).rejects.toThrow("diffs");
    await expect(w.command({ type: "session-link.share", id: "constructor", diffs: false })).rejects.toThrow("no such session");
    expect(shared).toBeNull();
  });

  it("shares a connection of the account, and changes, ends and leaves shares", async () => {
    const now = (await answer({ type: "model-shares" })) as ModelSharesView;
    expect(now.owned).toMatchObject([{ id: "s1", link: "https://example.test/join/models#made-up-invite", members: [{ id: "u2", line: "kim@example.test · 12 of 200 today" }] }]);
    expect(now.connections, "one that is shared already isn't offered").toEqual([{ id: "c2", label: "Office server", models: ["qwen3.8-9b", "gpt-oss-20b"] }]);
    const share = { type: "model-shares.create", connection: "c2", name: " Friends ", perDay: 50, maxMembers: 0 };
    await w.command({ ...share, models: "" });
    await w.command({ ...share, models: "qwen3.8-9b, \n" });
    await w.command({ type: "model-shares.change", id: "s1", perDay: 5 });
    await w.command({ type: "model-shares.change", id: "s1", link: "off" });
    await w.command({ type: "model-shares.delete", id: "s&1" });
    await w.command({ type: "model-shares.remove", id: "s1", user: "u2" });
    await w.command({ type: "model-shares.leave", id: "s2" });
    const made = { connection: "c2", name: "Friends", perDay: 50, maxMembers: 1 };
    expect(asked).toEqual([
      ["POST", "/api/model-shares", { ...made, models: ["qwen3.8-9b", "gpt-oss-20b"] }],
      ["POST", "/api/model-shares", { ...made, models: ["qwen3.8-9b"] }],
      ["PATCH", "/api/model-shares", { id: "s1", perDay: 5 }],
      ["PATCH", "/api/model-shares", { id: "s1", link: "off" }],
      ["DELETE", "/api/model-shares?id=s%261", null],
      ["DELETE", "/api/model-shares/members?share=s1&user=u2", null],
      ["DELETE", "/api/model-shares/members?share=s2", null],
    ]);
    await expect(w.command({ type: "model-shares.change", id: "s1", link: "old" })).rejects.toThrow("link");
  });

  it("lists every skill, turns one off for chats and Code, and gives one as it is written", async () => {
    const all = (await answer({ type: "skills.all" })) as SkillsAll;
    expect(all.own.map((s) => s.name)).toEqual(["summarize", "deck"]);
    expect([all.chat.some((s) => s.name === "translate"), all.code.some((s) => s.name === "review"), all.off]).toEqual([true, true, []]);
    await w.command({ type: "skills.on", name: "translate", on: false });
    expect(await w.command({ type: "skills.all" })).toMatchObject({ off: ["translate"] });
    expect(await w.command({ type: "skills" })).not.toContainEqual(expect.objectContaining({ name: "translate" }));
    const offered = (await answer({ type: "skills" })) as { name: string; hint?: string; source: string }[];
    expect(offered).toContainEqual(expect.objectContaining({ name: "summarize", source: "user", hint: "the task" }));
    await w.command({ type: "settings", change: { skills: false } });
    expect(await w.command({ type: "skills" })).toEqual([]);
    await w.command({ type: "settings", change: { skills: true } });
    await w.command({ type: "skills.on", name: "translate", on: true });
    expect(await w.command({ type: "skills.all" })).toMatchObject({ off: [] });
    expect(await answer({ type: "skills.text", name: "deck", from: "own" })).toEqual({ name: "deck", description: "", body: "1. Ask who it is for." });
    expect(await w.command({ type: "skills.text", name: "summarize", from: "chat" }), "the built-in one, not the user's own").toMatchObject({ description: "Summarize a text, page or file" });
    await expect(w.command({ type: "skills.text", name: "review", from: "chat" })).rejects.toThrow("name");
  });

  it("records other keys for a shortcut, by the page's rules", async () => {
    const keys = (id: string) => w.state().shortcuts.list.find((s) => s.id === id);
    expect(keys("searchChats")).toEqual({ id: "searchChats", keys: "mod+k", also: [], shown: ["Ctrl", "K"], own: false });
    expect(await answer({ type: "shortcut.set", id: "searchChats", keys: "f" })).toEqual({ refused: "needs-modifier", shown: ["F"] });
    expect(await answer({ type: "shortcut.set", id: "searchChats", keys: "mod+b" })).toEqual({ other: "sidebar", shown: ["Ctrl", "B"] });
    expect(keys("searchChats")?.keys).toBe("mod+k");
    await w.command({ type: "shortcut.set", id: "searchChats", keys: "mod+b", take: true });
    await until(() => keys("searchChats")?.keys === "mod+b");
    expect(keys("sidebar")).toMatchObject({ keys: null, shown: [], own: true });
    record("a shortcut taken");
    expect(await answer({ type: "shortcut.reset", id: "sidebar" })).toEqual({ other: "searchChats" });
    await w.command({ type: "shortcut.reset" });
    await until(() => keys("sidebar")?.keys === "mod+b");
    await expect(w.command({ type: "shortcut.set", id: "nothing", keys: "mod+j" })).rejects.toThrow("id");
  });

  it("keeps presets, and picks one", async () => {
    const preset = { name: "Coach", model: w.state().models[0].id, instructions: "Be kind.", think: true, temperature: 9 };
    await w.command({ type: "preset.save", preset });
    const [made] = w.state().settings.presets!;
    // The page's own limits.
    expect(made).toMatchObject({ name: "Coach", temperature: 2 });
    await w.command({ type: "preset.save", preset: { ...made, name: "Kind coach" } });
    await w.command({ type: "preset", id: made.id });
    expect(w.state().settings).toMatchObject({ preset: made.id, think: true, presets: [{ id: made.id, name: "Kind coach" }] });
    await w.command({ type: "preset.remove", id: made.id });
    expect(w.state().settings.presets).toEqual([]);
    expect(w.state().settings.preset).toBeUndefined();
    await expect(w.command({ type: "preset.save", preset: { name: "" } })).rejects.toThrow("preset");
    await w.command({ type: "settings", change: { think: false } });
  });

  it("says where the account is signed in", async () => {
    expect(await answer({ type: "account.devices" })).toMatchObject([{ name: "NeuralGTR Desktop on Linux", current: true }, { name: "Safari on iOS", current: false }]);
  });

  it("shows the account and changes it, the service checking the password", async () => {
    const page = (await answer({ type: "account.page" })) as AccountPageView;
    expect(page).toMatchObject({ name: "Sam", hasPassword: true, twoFactor: false, site: "https://example.test", usage: { today: 6, allowance: [{ used: 30 }, { used: 100, frees: "Full. Frees up in 2 h." }] } });
    expect(page.unconfirmed).toContain("sam@example.test");
    expect(page.devices[1]).toMatchObject({ current: true, line: expect.stringMatching(/^192\.0\.2\.1 · active just now · signed in .* with a password$/) });

    const events = (await w.command({ type: "account.activity" })) as AccountActivityView[];
    expect(events).toMatchObject([{ name: "Signed in", newDevice: true }, { name: "something.new", byStaff: true }]);
    expect(events[0].line).toMatch(/ · Safari on iOS · with a two-step code · 192\.0\.2\.1$/);
    // The hour depends on where the test runs.
    answers.push({ type: "account.activity", answer: events.map((e) => ({ ...e, line: "20 Dec 2026, 12:00" })) });

    expect(await answer({ type: "account.name", name: "Sam B" })).toMatchObject({ said: "Saved.", error: null, account: { name: "Sam B" } });
    // A refusal is an answer, and nothing changed.
    expect(await answer({ type: "account.email", email: "new@example.test", password: "wrong" })).toEqual({ said: null, error: "That password isn't right.", confirm: false, account: null });
    expect(await w.command({ type: "account.email", email: "new@example.test", password: PASSWORD })).toMatchObject({ said: expect.stringContaining("Open the link") });
    expect(await w.command({ type: "account.confirmEmail" })).toMatchObject({ said: expect.stringContaining("on its way to sam@example.test") });

    const asks = accountAsks.length;
    expect(await w.command({ type: "account.password", password: PASSWORD, next: "one", again: "two" })).toMatchObject({ error: "The new passwords don't match." });
    expect(accountAsks).toHaveLength(asks);
    expect(await w.command({ type: "account.password", password: PASSWORD, next: "a longer one", again: "a longer one" })).toMatchObject({ error: null });
    expect(accountAsks.at(-1)).toEqual(["POST", "/api/account/password", { current: PASSWORD, next: "a longer one" }]);

    expect(await answer({ type: "account.2fa", step: "setup", password: PASSWORD })).toMatchObject({ setup: { key: TOTP_KEY } });
    expect(await w.command({ type: "account.2fa", step: "enable", code: "000000" })).toMatchObject({ error: "That code isn't right." });
    expect(await answer({ type: "account.2fa", step: "enable", code: "123456" })).toMatchObject({ codes: RECOVERY, account: { twoFactor: true } });
    expect(await w.command({ type: "account.2fa", step: "recovery", password: PASSWORD })).toMatchObject({ codes: RECOVERY });
    expect(await w.command({ type: "account.2fa", step: "disable", password: PASSWORD })).toMatchObject({ said: expect.stringContaining("off"), account: { twoFactor: false } });
    expect(await w.command({ type: "account.2fa", step: "other" })).toMatchObject({ error: expect.stringContaining("step") });

    expect(await w.command({ type: "account.removePasskey", id: "k1", name: "Phone", password: PASSWORD })).toMatchObject({ said: expect.stringContaining("Phone") });
    expect(await w.command({ type: "account.signOutDevice", id: "d2" })).toMatchObject({ said: null, error: null });
    expect(await w.command({ type: "account.signOutOthers" })).toMatchObject({ said: "Signed out 1 device." });
    expect(await answer({ type: "account.export" })).toMatchObject({ name: "neuralgtr-account.json" });

    // Without a password the service asks for a fresh Google sign-in, on its own site.
    profile.hasPassword = false;
    expect(await answer({ type: "account.delete", email: "sam@example.test" })).toMatchObject({ confirm: true, account: null });
    // The email has to be typed out, whoever asks.
    const before = accountAsks.length;
    await expect(w.command({ type: "account.delete", email: "kim@example.test", password: PASSWORD })).rejects.toThrow("sam@example.test");
    expect(accountAsks).toHaveLength(before);
    profile.hasPassword = true;

    const seen = JSON.stringify([w.state(), folded, recorded]);
    for (const hidden of [PASSWORD, TOTP_KEY, ...RECOVERY]) expect(seen).not.toContain(hidden);
    expect(JSON.stringify(answers)).not.toContain(PASSWORD);
  });

  it("names the town at a position, which it rounds first", async () => {
    asked.length = 0;
    expect(await answer({ type: "place.name", latitude: 52.51704, longitude: 13.38886 })).toBe("Berlin, Germany");
    expect(asked).toEqual([["GET", "/api/geo?lat=52.52&lon=13.39", null]]);
    await expect(w.command({ type: "place.name", latitude: 0, longitude: 0 })).rejects.toThrow("Couldn't name that place.");
    await expect(w.command({ type: "place.name", latitude: 91, longitude: 0 })).rejects.toThrow("latitude");
  });

  it("searches Hugging Face for models", async () => {
    expect(await answer({ type: "local.search", query: "gemma" })).toMatchObject([{ maker: "Google" }, { gated: true }]);
    await answer({ type: "local.files", repo: "bartowski/gemma-4-12b-it-GGUF" });
    await expect(w.command({ type: "local.search", query: "down" })).rejects.toThrow("503");
    await expect(w.command({ type: "local.search", query: "x", engine: "other" })).rejects.toThrow("engine");
  });

  it("never tells the app the gateway's key", () => {
    expect(JSON.stringify([w.state(), folded, recorded, answers])).not.toContain(GATEWAY_KEY);
  });

  it("lists the other computers whose models are used here, and forgets one", async () => {
    const { keepComputer, setComputerStore } = await import("@/lib/pairing/anywhere-store");
    const { textComputerStore } = await import("@/lib/pairing/saved-computers");
    const { importKey } = await import("@/lib/pairing/channel");
    let kept: string | null = null;
    setComputerStore(textComputerStore({ read: () => kept, write: (text) => void (kept = text) }, () => true));
    const room = "abcdefghijklmnopqrstuv";
    const studio = { id: "anywhere0000abcd", name: "Studio", platform: "darwin", models: [{ id: "qwen3.8-9b" }], room, key: await importKey(room + room.slice(1), true), relay: "https://example.test", pairedAt: 1 };
    await keepComputer({ ...studio, guest: { perDay: 50, left: 12 } });
    await until(() => w.state().computers.list.length === 1);
    expect(w.state().computers.list).toEqual([{ id: studio.id, account: null, name: "Studio", reach: "idle", line: "Ready", about: [{ words: "1 model", note: expect.stringMatching(/\S/) }, { words: "Shared with you by its owner", note: expect.stringContaining("someone else") }, { words: "12 of 50 requests left today" }] }]);
    await until(() => w.state().models.some((m) => m.provider?.label === "Studio"));
    await w.command({ type: "computers.join", link: "https://example.test/pair/models#nothing" });
    await until(() => w.state().computers.join.status === "failed");
    record("computers");
    expect(JSON.stringify(w.state())).not.toContain(room);
    await w.command({ type: "computers.remove", id: studio.id });
    expect([w.state().computers.list, kept]).toEqual([[], null]);
    expect(await answer({ type: "computers" })).toEqual([{ id: "k2", name: "Office" }]);
    await expect(w.command({ type: "computers.join", account: "gone" })).rejects.toThrow("didn’t let");
  });

  it("shows what the account may keep before anyone signs in", async () => {
    const features = { providers: true, sync: false, schedules: true, sharing: true };
    listeners.get("account:changed")!({ status: "signed-out", server: "https://example.test", error: null, features });
    await until(() => w.state().account.off.length > 0);
    expect(w.state().account).toMatchObject({ status: "signed-out", off: ["sync"] });
  });

  it("starts again when the app signs in", async () => {
    listeners.get("account:changed")!({ status: "waiting", server: "https://example.test" });
    await until(() => w.state().account.status === "waiting");
    listeners.get("account:changed")!({ status: "signed-in", server: "https://example.test", user: { id: "u1", email: "sam@example.test", name: "Sam" } });
    await until(() => reloaded === 1);
    expect(crashes).toEqual([]);
  });

  describe("voice mode", () => {
    /** So many tenths of a second from the window's microphone, as loud as this. */
    const hear = async (tenths: number, loud: number) => {
      const audio = Buffer.from(Int16Array.from({ length: 1600 }, (_, i) => Math.sin(i / 5) * loud * 32767).buffer).toString("base64");
      for (let i = 0; i < tenths; i++) {
        clock += 100;
        await w.command({ type: "voice.sound", audio });
      }
    };
    const voice = () => w.state().voice;
    const now = (status: string) => until(() => voice()?.status === status);
    const plays = (n: number) => until(() => sound.filter((s) => s.do === "play").length === n);
    const start = async () => {
      sound.length = spoken.length = 0;
      await w.command({ type: "voice.start" });
      await until(() => sound.length && voice()?.status === "starting");
      expect(sound).toEqual([{ do: "listen" }]);
    };
    beforeAll(async () => {
      await idle();
      await w.command({ type: "new" });
      changed({ settings: { ...local.settings, listenWith: "whisper-small" } });
    });
    afterAll(() => changed({ settings: { ...local.settings, listenWith: null } }));

    it("hears a turn, sends it, and speaks the reply while it is written; what it hears of that is left out", async () => {
      await start();
      expect(voice()).toMatchObject({ status: "starting", failed: false, place: "The recording stays on this computer." });
      await w.command({ type: "voice.mic" });
      await now("listening");
      const n = replies.length;
      says = " When is high tide? ";
      await hear(5, 0);
      await hear(6, 0.3);
      await now("hearing");
      await hear(10, 0);
      const r = await next(n);
      expect(r.body.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("When is high tide?") });
      await now("thinking");
      expect(voice()?.heard).toBe("When is high tide?");
      r.say("High tide is at noon. It falls");
      await plays(1);
      expect(spoken[0].text).toBe("High tide is at noon.");
      await now("speaking");
      await until(() => last().content === "High tide is at noon. It falls");
      record("voice");
      r.say(" until six in the evening, so go early and take a towel with you.");
      r.end();
      await plays(2);
      // What is left of the loudspeaker in the microphone.
      await hear(15, 0.1);
      const all = sound.flatMap((s) => (s.do === "play" ? [s] : []));
      await w.command({ type: "voice.played", n: all[0].n });
      expect(voice()?.status).toBe("speaking");
      await w.command({ type: "voice.played", n: all[1].n });
      await now("listening");
      await hear(2, 0.005);
      await hear(10, 0);
      expect(voice()?.status).toBe("listening");
      expect(replies.length).toBe(n + 1);

      // The next turn, whose reply is stopped with a tap.
      await hear(6, 0.3);
      await hear(10, 0);
      const second = await next(n + 1);
      second.say("The tide is caused by the moon and by the sun. And");
      await plays(3);
      await w.command({ type: "voice.interrupt" });
      await now("listening");
      expect(sound.at(-1)).toEqual({ do: "quiet" });
      await idle();

      // The user talks over the next one, and is heard from their first word on.
      await hear(6, 0.3);
      await hear(10, 0);
      const third = await next(n + 2);
      third.say("There are two high tides a day in most places. And");
      await plays(4);
      await now("speaking");
      expect(voice()?.talkOver).toBe(true);
      await hear(5, 0.1);
      expect(third.stopped).toBe(false);
      says = " And tomorrow? ";
      await hear(8, 0.9);
      await until(() => third.stopped);
      expect(sound.at(-1)).toEqual({ do: "quiet" });
      await hear(10, 0);
      const fourth = await next(n + 3);
      expect(fourth.body.messages.at(-1)).toMatchObject({ content: expect.stringContaining("And tomorrow?") });
      await until(() => w.state().replying.length);
      fourth.end();
      await idle();
      await w.command({ type: "voice.end" });
      await until(() => !voice() && sound.at(-1)!.do === "close");
      record("voice over");
    });

    it("talks with OpenAI's realtime model over a socket, on the user's own connection", async () => {
      class Line {
        static last: Line;
        readyState = 0;
        sent: Record<string, unknown>[] = [];
        closed = false;
        onopen = () => {};
        onclose = () => {};
        onmessage: (m: { data: string }) => void = () => {};
        readonly url: string;
        readonly protocols: string[];
        constructor(url: string, protocols: string[]) {
          [this.url, this.protocols] = [url, protocols];
          Line.last = this;
        }
        send = (data: string) => void this.sent.push(JSON.parse(data));
        close = () => void (this.closed = true);
        says = (e: object) => this.onmessage({ data: JSON.stringify(e) });
      }
      const real = globalThis.WebSocket;
      vi.stubGlobal("WebSocket", Line);
      const was = w.state().settings;
      try {
        await w.command({ type: "provider.save", kind: "openai", label: "Mine", baseUrl: "https://api.openai.com/v1", key: KEY, models: "gpt-5", headers: "", where: "device" });
        await until(() => w.state().models.some((m) => m.id.endsWith("gpt-5")));
        const model = w.state().models.find((m) => m.id.endsWith("gpt-5"))!.id;
        await w.command({ type: "settings", change: { model, realtimeVoice: true } });
        await start();
        expect(voice()).toMatchObject({ place: "What you say goes to OpenAI, with your own key." });
        await w.command({ type: "voice.mic" });
        await until(() => calls.length);
        expect(calls[0]).toMatchObject({ socket: true, model, voice: "marin" });
        expect(JSON.stringify(calls)).not.toContain(KEY);
        await until(() => Line.last);
        const line = Line.last;
        expect([line.url, line.protocols]).toEqual(["wss://api.openai.com/v1/realtime?model=gpt-realtime", ["realtime", "openai-insecure-api-key.made-up-pass"]]);
        line.readyState = 1;
        line.onopen();
        await now("listening");
        // What is heard goes there, at the rate it takes.
        await hear(10, 0.3);
        const audio = line.sent.filter((e) => e.type === "input_audio_buffer.append").map((e) => Buffer.from(String(e.audio), "base64").length);
        expect(audio.reduce((a, b) => a + b, 0)).toBeGreaterThan(2 * 24_000 - 20);
        line.says({ type: "input_audio_buffer.speech_started" });
        await now("hearing");
        line.says({ type: "input_audio_buffer.speech_stopped" });
        line.says({ type: "conversation.item.input_audio_transcription.completed", transcript: "Is it raining?" });
        await now("thinking");
        expect(voice()?.heard).toBe("Is it raining?");
        const second = Buffer.from(Int16Array.from({ length: 24_000 }, (_, i) => Math.sin(i / 5) * 6000).buffer).toString("base64");
        line.says({ type: "response.created", response: { id: "r1" } });
        line.says({ type: "response.output_audio.delta", response_id: "r1", item_id: "i1", delta: second });
        line.says({ type: "response.output_audio_transcript.done", transcript: "Not today." });
        await now("speaking");
        await plays(1);
        // It hears itself: silence goes there instead.
        line.sent.length = 0;
        await hear(3, 0.05);
        // But for the moment that was cut off by the end of the last piece.
        expect(line.sent.every((e) => !Buffer.from(String(e.audio), "base64").subarray(6).some(Boolean))).toBe(true);
        // A tap in the middle: what wasn't heard is taken back, and what still comes of it isn't played.
        line.sent.length = 0;
        await w.command({ type: "voice.interrupt" });
        expect(line.sent).toEqual([{ type: "response.cancel" }, { type: "conversation.item.truncate", item_id: "i1", content_index: 0, audio_end_ms: 300 }]);
        expect(sound.at(-1)).toEqual({ do: "quiet" });
        await now("listening");
        line.says({ type: "response.output_audio.delta", response_id: "r1", item_id: "i1", delta: second });
        line.says({ type: "response.done", response: { id: "r1", status: "cancelled" } });
        // The next one is heard to its end.
        line.says({ type: "response.created", response: { id: "r2" } });
        line.says({ type: "response.output_audio.delta", response_id: "r2", item_id: "i2", delta: second });
        line.says({ type: "response.done", response: { id: "r2", status: "completed" } });
        await plays(2);
        await now("speaking");
        const piece = sound.at(-1)!;
        await w.command({ type: "voice.played", n: piece.do === "play" ? piece.n : 0 });
        await now("listening");
        expect(w.state().messages.slice(-2).map((m) => [m.role, m.content])).toEqual([["user", "Is it raining?"], ["assistant", "Not today."]]);
        expect(JSON.stringify(w.state())).not.toContain("made-up-pass");
        line.says({ type: "response.done", response: { id: "r3", status: "failed", status_details: { error: { code: "insufficient_quota" } } } });
        await until(() => voice()?.failed);
        expect([voice()?.title, line.closed, sound.at(-1)]).toEqual(["OpenAI: insufficient_quota", true, { do: "close" }]);
        await w.command({ type: "voice.end" });
        await until(() => !voice());
      } finally {
        vi.stubGlobal("WebSocket", real);
        await w.command({ type: "settings", change: { model: was.model, realtimeVoice: false } });
      }
    });

    it("says why it can't, and turns the microphone off", async () => {
      await start();
      await w.command({ type: "voice.mic", refused: true, error: "no" });
      await until(() => voice()?.failed);
      expect(voice()).toMatchObject({ status: "off", title: expect.stringMatching(/microphone.*Settings/i) });
      await w.command({ type: "voice.end" });
      await until(() => !voice());

      // Nothing on this computer speaks.
      mute = true;
      await start();
      await w.command({ type: "voice.mic" });
      const n = replies.length;
      await now("listening");
      await hear(6, 0.3);
      await hear(10, 0);
      const r = await next(n);
      r.say("Hello there.");
      r.end();
      await until(() => voice()?.failed);
      expect(voice()?.title).toBe("There is no voice on this computer.");
      expect(sound.at(-1)).toEqual({ do: "close" });
      await w.command({ type: "voice.end" });
      await until(() => !voice());
      mute = false;

      // The computer's own voice reads when Settings → Voice has the natural one off, also with a model that could.
      const model = { ...small, id: "speaker", repo: "acme/speaker" };
      changed({ models: [...local.models, model], settings: { ...local.settings, speakWith: "speaker" } });
      for (const [naturalVoice, by] of [[false, 1], [true, 0]] as const) {
        await w.command({ type: "settings", change: { naturalVoice } });
        await start();
        await w.command({ type: "voice.mic" });
        await now("listening");
        const n = replies.length;
        await hear(6, 0.3);
        await hear(10, 0);
        const r = await next(n);
        r.say("Hello there.");
        r.end();
        await plays(1);
        expect(spoken).toHaveLength(by);
        await w.command({ type: "voice.end" });
        await idle();
      }
      changed({ models: local.models.filter((m) => m.id !== "speaker"), settings: { ...local.settings, speakWith: null } });

      // Nothing listens: the microphone isn't even asked for.
      changed({ settings: { ...local.settings, listenWith: null } });
      sound.length = 0;
      await w.command({ type: "voice.start" });
      await until(() => voice()?.failed);
      expect(voice()?.title).toContain("Settings → Models → On this computer");
      expect(sound).toEqual([]);
      await w.command({ type: "voice.end" });
    });
  });

  it("says what a reply in Code waits for", async () => {
    const provider = "This Mac: Tiny";
    const said = async (more: object) => ((await answer({ type: "wait.steps", ...more })) as WaitStep[]).map((s) => `${s.after} ${s.title}`);
    expect(await said({ provider, reading: { done: 40, total: 4000 } })).toEqual(["2500 Getting ready to answer… 1%"]);
    expect(await said({ provider, warm: true })).toEqual(["2500 Working on it…", "60000 Your computer is taking a while…"]);
    // Whether it is loaded comes from the app, whatever the session thinks.
    setLocalStates({ [provider]: false });
    expect(await said({ provider, warm: true })).toContain("2500 Loading the model on your computer…");
    setLocalStates({ [provider]: true });
    expect(await said({ provider })).toContain("2500 Working on it…");
    expect(await said({ files: true, warm: true })).toEqual(["2500 Reading your files…", "45000 Taking longer than usual…"]);
    // A model of ours that a chat had an answer from a moment ago is on.
    markModelActive(0);
    expect(await said({})).toContain("7000 Starting the GPU…");
    markModelActive();
    expect(await said({})).toEqual(["2500 Working on it…", "45000 Taking longer than usual…"]);
    await expect(w.command({ type: "wait.steps", reading: { done: 1, total: 0 } })).rejects.toThrow();
  });

  it("shows a reply that searched without its numbers, or with them and what to check", async () => {
    const sources = [
      { n: 1, title: "Tides", url: "https://www.example.com/tides", snippet: "", published: "2025-11-02", figures: ["12.4"], names: ["tides"] },
      { n: 2, title: "Moon", url: "https://moon.example.org/", snippet: "", figures: ["384400"], names: ["moon"] },
    ];
    const content = "High tide comes every 12.4 hours [1]. The Moon is 999.9 km away [2].";
    const messages = [
      { id: "s1", role: "user", content: "How often is high tide?" },
      { id: "s2", role: "assistant", content, search: { status: "done", queries: ["high tide"], sources } },
    ];
    await w.command({ type: "backup.add", text: JSON.stringify([{ id: "searched", title: "Tides", updatedAt: clock, messages }]) });
    await w.command({ type: "open", id: "searched" });
    const plain = "High tide comes every 12.4 hours. The Moon is 999.9 km away.";
    expect(last()).toMatchObject({ content: plain, under: { list: [{ n: 1, cited: true }, { n: 2, cited: true }], sites: "example.com, moon.example.org" } });
    expect(last()).not.toHaveProperty("shown");
    expect(last().under).not.toHaveProperty("unverified");
    record("sources");
    await w.command({ type: "settings", change: { citations: true } });
    expect(last().content).toBe(content);
    expect(last().shown).toContain("[[1]](https://www.example.com/tides)");
    expect(last().under!.unverified).toContain("999.9 [2]");
    record("citations");
    await w.command({ type: "settings", change: { citations: false } });
    await w.command({ type: "new" });
    await w.command({ type: "delete", id: "searched" });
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
