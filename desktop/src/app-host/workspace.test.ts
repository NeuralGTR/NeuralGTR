/**
 * The chats' worker as the native app's host runs it: the real bundle in a real thread, through the real loopback door,
 * with a made-up server behind it. What the chats themselves do is web/src/lib/workspace/headless.test.ts.
 */

import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { applyChatEvent, type ChatEvent, type ChatState } from "@/lib/workspace/protocol";
import type { CodePart } from "@/lib/workspace/worker";

import { workspaceBundle } from "../../scripts/workspace-bundle.mjs";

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

async function answer(req: Request): Promise<Response> {
  const url = new URL(req.url);
  asked.push({ path: url.pathname, body: await req.text() });
  if (url.pathname === "/api/auth/session") return Response.json({ mode: "optional", user: null, announcement: "" });
  if (url.pathname === "/api/models") return Response.json({ data: [{ id: "small-model", context_length: 32_000 }] });
  if (url.pathname === "/api/chat") {
    const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    return new Response(`${chunk({ content: "Hello " }, null)}${chunk({ content: "there" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  }
  return Response.json({ error: "Not here." }, { status: 404 });
}

const open = () =>
  openWorkspace({
    script: path.join(dir, "worker.cjs"),
    data: () => ({ file, door, platform: "linux", locale: "en", language: null, languages: ["en-GB"] }),
    call: async (channel) => {
      if (channel === "account:status") return account;
      if (channel === "agent:providers-get") return { keychain: true, providers: null, search: null };
      if (channel === "chat:mcp-tools") return { servers: [] };
      throw new Error("Not in this test.");
    },
    notice: (channel, data) => {
      notices.push(channel);
      if (channel === "chat:event" && state) state = applyChatEvent(state, data as ChatEvent);
    },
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

  it("takes Code's settings from the host and gives changes back", async () => {
    await w.command({ type: "look", theme: "dark" });
    expect(state!.look.theme).toBe("dark");
    // Unchanged ones aren't sent back.
    expect(code.skillsOff).toEqual(["review"]);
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

  it("saves as it stops, for the user alone", async () => {
    await w.command({ type: "rename", id: Object.values(state!.chats).find((c) => !c.empty)!.id, title: "Kept at the end" });
    await w.stop();
    await expect(w.state()).rejects.toThrow("closing");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    w = open();
    await load();
    expect(Object.values(state!.chats).map((c) => c.title)).toContain("Kept at the end");
  });
});
