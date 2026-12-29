import { describe, expect, it } from "vitest";

import type { ModelInfo } from "@/lib/chat/api-client";

import { accountTransition, canSend, type ChatEvent, type ChatState, MAX_STEPS, needsVision, newChat, pickable, type RoundCall, slimChat, startAccount, startPanel, transition, workingLabel } from "./panel-machine";

const idle = () => startPanel(newChat("c1", "m", 0));
const play = (s: ChatState, ...evs: ChatEvent[]) => evs.reduce((st, ev) => transition(st, ev).state, s);
const send = (attempt = 1): ChatEvent => ({ type: "send", attempt, text: "open example", wire: "open example\n\n(I'm looking at tab 7)", now: 1 });
const call = (id: string, ref = "e1"): RoundCall => ({ id, name: "user_browser_click", json: JSON.stringify({ tab: 7, ref }), label: `Clicked ${ref}`, args: { tab: 7, ref } });

const IMG = "data:image/jpeg;base64,AAAA";

describe("side-panel chat", () => {
  it("sends once: a second send while replying does nothing", () => {
    const first = transition(idle(), send());
    expect(first.state.status).toBe("replying");
    expect(first.effects).toEqual([{ type: "request", attempt: 1 }]);
    expect(first.state.chat.title).toBe("open example");
    // The model gets the tab note; the transcript shows what the person typed.
    expect(first.state.chat.messages[0].content).toContain("tab 7");
    expect(transition(first.state, send(2)).state).toBe(first.state);
  });

  it("runs a round's tool calls in order, then asks the model again with every result", () => {
    let s = play(idle(), send(), { type: "delta", attempt: 1, text: "On it." });
    const fin = transition(s, { type: "finished", attempt: 1, calls: [call("call_0"), call("call_1", "e2")], reason: "stop", now: 2 });
    expect(fin.effects.map((e) => e.type === "run-tool" && e.id)).toEqual(["call_0", "call_1"]);
    s = fin.state;
    expect(s.chat.messages.at(-1)).toMatchObject({ role: "assistant", content: "On it.", tool_calls: [{ id: "call_0" }, { id: "call_1" }] });
    expect(workingLabel(s, 3)).toEqual({ title: "Clicking e1…" });
    const one = transition(s, { type: "tool-done", attempt: 1, id: "call_0", ok: true, output: "Clicked e1.", now: 5 });
    expect(one.effects).toEqual([]);
    const two = transition(one.state, { type: "tool-done", attempt: 1, id: "call_1", ok: false, output: "No element e2.", now: 5 });
    expect(two.effects).toEqual([{ type: "request", attempt: 1 }]);
    expect(two.state.chat.messages.slice(-2)).toEqual([
      { role: "tool", tool_call_id: "call_0", content: "Clicked e1." },
      { role: "tool", tool_call_id: "call_1", content: "No element e2." },
    ]);
    const done = play(two.state, { type: "delta", attempt: 1, text: "Done." }, { type: "finished", attempt: 1, calls: [], reason: "stop", now: 3 });
    expect(done.status).toBe("idle");
    expect(done.chat.messages.at(-1)).toEqual({ role: "assistant", content: "Done." });
  });

  it("gives reused call ids (call_0 every round) their own id, so results land on the right step", () => {
    let s = play(idle(), send(), { type: "finished", attempt: 1, calls: [call("call_0")], reason: null, now: 2 }, { type: "tool-done", attempt: 1, id: "call_0", ok: true, output: "a", now: 5 });
    const r = transition(s, { type: "finished", attempt: 1, calls: [call("call_0")], reason: null, now: 3 });
    expect(r.effects).toEqual([expect.objectContaining({ type: "run-tool", id: "call_0_2" })]);
    s = play(r.state, { type: "tool-done", attempt: 1, id: "call_0_2", ok: true, output: "b", now: 5 });
    expect(s.chat.items.filter((i) => i.kind === "step").map((i) => i.kind === "step" && i.step.output)).toEqual(["a", "b"]);
  });

  it("sends a refused call's error straight back to the model without running anything", () => {
    const bad: RoundCall = { id: "x", name: "bash", json: "{}", label: "bash", error: "bash isn't available here." };
    const r = transition(play(idle(), send()), { type: "finished", attempt: 1, calls: [bad], reason: null, now: 2 });
    expect(r.effects).toEqual([{ type: "request", attempt: 1 }]);
    expect(r.state.chat.messages.at(-1)).toEqual({ role: "tool", tool_call_id: "x", content: "bash isn't available here." });
  });

  it("stops at the step cap instead of looping for ever", () => {
    const many = Array.from({ length: MAX_STEPS + 1 }, (_, i) => call(`c${i}`));
    const r = transition(play(idle(), send()), { type: "finished", attempt: 1, calls: many, reason: null, now: 2 });
    expect(r.state.status).toBe("idle");
    expect(r.effects).toEqual([]);
  });

  it("stop answers every unfinished call, so the next request is well-formed", () => {
    const s = play(idle(), send(), { type: "finished", attempt: 1, calls: [call("a"), call("b")], reason: null, now: 2 }, { type: "tool-done", attempt: 1, id: "a", ok: true, output: "ok", now: 5 }, { type: "stop", now: 3 });
    expect(s.status).toBe("idle");
    const msgs = s.chat.messages;
    expect(msgs.at(-1)).toMatchObject({ role: "tool", tool_call_id: "b" });
    expect(s.chat.items.some((i) => i.kind === "step" && i.step.id === "b" && i.step.status === "stopped")).toBe(true);
  });

  it("ignores results of an attempt that was stopped", () => {
    const s = play(idle(), send(1), { type: "stop", now: 2 });
    const again = transition(s, send(2)).state;
    expect(transition(again, { type: "delta", attempt: 1, text: "late" }).state).toBe(again);
    expect(transition(again, { type: "failed", attempt: 1, error: "x", now: 3 }).state).toBe(again);
  });

  it("a failed request ends the turn with the error and answers waiting calls", () => {
    const s = play(idle(), send(), { type: "finished", attempt: 1, calls: [call("a")], reason: null, now: 2 }, { type: "failed", attempt: 1, error: "Server down", now: 3 });
    expect(s).toMatchObject({ status: "idle", error: "Server down" });
    expect(s.chat.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "a" });
  });

  it("a restarted stream drops what came so far", () => {
    const s = play(idle(), send(), { type: "delta", attempt: 1, text: "half" }, { type: "restart", attempt: 1 }, { type: "delta", attempt: 1, text: "whole" });
    expect(s.chat.items.at(-1)).toEqual({ kind: "reply", text: "whole", reasoning: "" });
  });

  it("can't send without text or a model", () => {
    expect(canSend(idle(), "  ", "m")).toBe(false);
    expect(canSend(idle(), "hi", "")).toBe(false);
    expect(canSend(idle(), "hi", "m")).toBe(true);
  });
});

describe("panel account", () => {
  it("asks for access first, then sign-in, and is ready once signed in", () => {
    let a = startAccount("https://n.example");
    a = accountTransition(a, { type: "loaded", attempt: 1, access: false, mode: null, user: null });
    expect(a).toMatchObject({ status: "signed-out", access: false });
    a = accountTransition(a, { type: "sign-in", attempt: 1 });
    expect(a.status).toBe("signing-in");
    a = accountTransition(a, { type: "signed-in", attempt: 1, mode: "optional", user: { email: "a@b.c" } });
    expect(a).toMatchObject({ status: "ready", user: { email: "a@b.c" } });
  });

  it("needs no sign-in on a server with accounts off", () => {
    expect(accountTransition(startAccount("http://localhost:3000"), { type: "loaded", attempt: 1, access: true, mode: "off", user: null })).toMatchObject({ status: "ready", user: null });
  });

  it("lets guests chat where accounts are optional, and sign in later from the menu", () => {
    let a = accountTransition(startAccount("s"), { type: "loaded", attempt: 1, access: true, mode: "optional", user: null });
    expect(a).toMatchObject({ status: "ready", user: null });
    a = accountTransition(a, { type: "sign-in", attempt: 1 });
    expect(a).toMatchObject({ status: "signing-in", guest: "optional" });
    // A sign-in that doesn't finish leaves them chatting as a guest, not locked out.
    expect(accountTransition(a, { type: "sign-in-failed", attempt: 1, error: "closed" })).toMatchObject({ status: "ready", user: null });
    a = accountTransition(a, { type: "signed-in", attempt: 1, mode: "optional", user: { email: "a@b.c" } });
    expect(accountTransition(a, { type: "signed-out", error: null })).toMatchObject({ status: "ready", user: null });
  });

  it("asks a signed-in person on a server that requires accounts to sign in, never a guest", () => {
    expect(accountTransition(startAccount("s"), { type: "loaded", attempt: 1, access: true, mode: "required", user: null })).toMatchObject({ status: "signed-out", access: true });
    const ready = accountTransition(startAccount("s"), { type: "loaded", attempt: 1, access: true, mode: "required", user: { email: "a@b.c" } });
    expect(accountTransition(ready, { type: "sign-in", attempt: 1 })).toBe(ready);
  });

  it("an ended token (401) goes back to sign-in with the reason", () => {
    const ready = accountTransition(startAccount("s"), { type: "loaded", attempt: 1, access: true, mode: "required", user: { email: "a@b.c" } });
    expect(accountTransition(ready, { type: "signed-out", error: "Sign in again." })).toMatchObject({ status: "signed-out", access: true, error: "Sign in again." });
  });

  it("ignores a load for an earlier server", () => {
    const a = accountTransition(startAccount("old"), { type: "load", attempt: 2, server: "new" });
    expect(accountTransition(a, { type: "loaded", attempt: 1, access: true, mode: "off", user: null })).toBe(a);
  });
});

describe("side-panel chat: images and the wait line", () => {
  it("sends attached images as image parts before the text, and an image alone is enough", () => {
    const r = transition(idle(), { type: "send", attempt: 1, text: "", wire: "", images: [IMG], now: 1 });
    expect(r.state.status).toBe("replying");
    expect(r.state.chat.messages[0].content).toEqual([
      { type: "image_url", image_url: { url: IMG } },
      { type: "text", text: "(See the image.)" },
    ]);
    expect(r.state.chat.items[0]).toMatchObject({ kind: "user", images: [IMG] });
    // Nothing typed and nothing attached is still not a message.
    expect(transition(idle(), { type: "send", attempt: 1, text: " ", wire: "", images: [], now: 1 }).effects).toEqual([]);
    expect(canSend(idle(), "", "m", 1)).toBe(true);
    expect(canSend(idle(), "", "m", 0)).toBe(false);
  });

  it("offers only models that read images while the chat has images, and keeps them out of storage", () => {
    const list = [{ id: "a", vision: true }, { id: "b" }] as ModelInfo[];
    const s = play(idle(), { type: "send", attempt: 1, text: "what's this", wire: "what's this", images: [IMG], now: 1 });
    expect(needsVision(idle().chat, 0)).toBe(false);
    expect(needsVision(idle().chat, 1)).toBe(true);
    expect(needsVision(s.chat, 0)).toBe(true);
    expect(pickable(list, true).map((m) => m.id)).toEqual(["a"]);
    expect(pickable(list, false)).toHaveLength(2);
    const kept = slimChat(s.chat);
    expect(JSON.stringify(kept)).not.toContain(IMG);
    expect(needsVision(kept, 0)).toBe(false);
    expect(kept.messages[0].content).toContain("what's this");
  });

  it("sends a round's screenshots to a model that sees, after every tool result", () => {
    const shot = (id: string): ChatEvent => ({ type: "tool-done", attempt: 1, id, ok: true, output: "Screenshot of x", image: IMG, see: true, now: 5 });
    const s = play(idle(), send(), { type: "finished", attempt: 1, calls: [call("a"), call("b")], reason: null, now: 2 }, shot("a"), shot("b"));
    const tail = s.chat.messages.slice(-3);
    expect(tail.map((m) => m.role)).toEqual(["tool", "tool", "user"]);
    expect(tail[2].content).toEqual([expect.objectContaining({ type: "text" }), { type: "image_url", image_url: { url: IMG } }, { type: "image_url", image_url: { url: IMG } }]);
    // A model that doesn't see images gets the text result only.
    const blind = play(idle(), send(), { type: "finished", attempt: 1, calls: [call("a")], reason: null, now: 2 }, { ...shot("a"), see: false } as ChatEvent);
    expect(blind.chat.messages.at(-1)).toMatchObject({ role: "tool" });
  });

  it("says what the main app says while our model hasn't started: connecting, then the GPU starting", () => {
    const s = play(idle(), send());
    expect(workingLabel(s, 1000)).toEqual({ title: "Thinking…" });
    expect(workingLabel(s, 4000)?.title).toBe("Connecting to the model…");
    expect(workingLabel(s, 12_000)?.title).toBe("Starting the GPU…");
    expect(workingLabel(s, 12_000, { warm: true })?.title).toBe("Working on it…");
    expect(workingLabel(s, 12_000, { provider: "OpenAI" })?.title).toBe("Waiting for OpenAI…");
    // Once text streams the line goes; after a round of tools the clock starts again from the tool's answer.
    expect(workingLabel(play(s, { type: "delta", attempt: 1, text: "Hi" }), 12_000)).toBeNull();
    const after = play(s, { type: "finished", attempt: 1, calls: [call("a")], reason: null, now: 2 }, { type: "tool-done", attempt: 1, id: "a", ok: true, output: "ok", now: 50_000 });
    expect(workingLabel(after, 51_000)).toEqual({ title: "Thinking…" });
    expect(workingLabel(after, 62_000)?.title).toBe("Starting the GPU…");
  });
});
