import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";

import { DEFAULT_CODE_SETTINGS, type CodeSettings } from "./code-settings";
import { createHost, type HostEnv } from "./host";
import type { AgentItem } from "./loop";
import { applyEvent, emptyView, type CodeSession, type HostView, type RunContext } from "./protocol";
import { MAX_TEAM_WAKES, findSession, heldConflict, heldFiles, normalPath, teamOrder, waitCycle } from "./team";
import { toolsFor } from "./tools";

const project: CodeProject = { id: "p1", name: "proj", root: "/proj", network: true, addedAt: 0 };
const ctx: RunContext = { project, model: "m", contextTokens: 32_000, sandbox: true, platform: "darwin" };

const session = (over: Partial<CodeSession> = {}): CodeSession => ({ id: "s1", projectId: "p1", title: "New session", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "full-auto", ...over });
const tool = (name: string, args: Record<string, unknown>, status: "done" | "error" | "running" = "done"): AgentItem => ({ kind: "tool", id: name + JSON.stringify(args), callId: "c", name, args, status, output: "" });

describe("team contracts", () => {
  it("holds the files a running turn edited, in one spelling, and not the ones it only read or failed to change", () => {
    const items = [
      tool("edit_file", { path: "old.ts" }),
      { kind: "user", id: "u", text: "next", at: 0 } as AgentItem,
      tool("edit_file", { path: "./src/a.ts" }),
      tool("read_file", { path: "src/b.ts" }),
      tool("write_file", { path: "src/c.ts" }, "error"),
      tool("move_file", { from: "x.ts", to: "y.ts" }, "running"),
      tool("apply_patch", { patch: "*** Begin Patch\n*** Update File: src/d.ts\n@@\n-a\n+b\n*** End Patch" }),
    ];
    expect(heldFiles(items, 1).sort()).toEqual(["src/a.ts", "src/d.ts", "x.ts", "y.ts"]);
    expect([normalPath("./a//b/"), normalPath("a\\b")]).toEqual(["a/b", "a/b"]);
    expect(heldConflict(["./src/a.ts"], [{ id: "s2", title: "Other", held: ["src/a.ts"] }])).toEqual({ path: "src/a.ts", title: "Other", id: "s2" });
    expect(heldConflict(["src/z.ts"], [{ id: "s2", title: "Other", held: ["src/a.ts"] }])).toBeNull();
  });

  it.each<[string, string | null]>([
    ["abcdef123", "abcdef123"],
    ["abcd", "abcdef123"],
    ["abc", null],
    ["Fix login", "abcdef123"],
    ["“fix LOGIN”", "abcdef123"],
    ["Twin", null],
    ["", null],
  ])("names a session by id, id start or unique title: %s", (ref, want) => {
    const list = [session({ id: "abcdef123", title: "Fix login" }), session({ id: "zz1", title: "Twin" }), session({ id: "zz2", title: "twin" })];
    expect(findSession(list, ref)?.id ?? null).toBe(want);
  });

  it("lists each lead's helpers right after it in the sidebar; a helper whose lead isn't listed keeps its place", () => {
    const list = [session({ id: "h1", lead: "l1" }), session({ id: "x" }), session({ id: "l1" }), session({ id: "h2", lead: "l1" }), session({ id: "h3", lead: "gone" })];
    expect(teamOrder(list).map((s) => s.id)).toEqual(["x", "l1", "h1", "h2", "h3"]);
  });

  it("refuses a wait that closes a loop, directly or through others", () => {
    const waits = new Map([
      ["b", ["c"]],
      ["c", ["a"]],
    ]);
    expect(waitCycle(waits, "a", ["b"])).toBe(true);
    expect(waitCycle(waits, "a", ["a"])).toBe(true);
    expect(waitCycle(waits, "d", ["b"])).toBe(false);
  });

  it("offers the team tools by role: none when off, no starting or merging helpers for a helper, reads and messages in plan mode", () => {
    const names = (mode: Parameters<typeof toolsFor>[0], team?: "full" | "helper") => toolsFor(mode, { team }).map((t) => t.function.name);
    const all = ["team_board", "message_session", "wait_for_sessions", "start_helper", "merge_helper"];
    expect(names("ask").filter((n) => all.includes(n))).toEqual([]);
    expect(names("ask", "full").filter((n) => all.includes(n))).toEqual(all);
    expect(names("ask", "helper").filter((n) => all.includes(n))).toEqual(["team_board", "message_session", "wait_for_sessions"]);
    expect(names("plan", "full").filter((n) => all.includes(n))).toEqual(["team_board", "message_session", "wait_for_sessions"]);
  });
});

type Step = { text?: string; calls?: { name: string; args: unknown }[]; hold?: Promise<void> };

/**
 * A host whose model answers each session from its own script, picked by a word in the session's first message, and a
 * fake desktop app that makes helper worktrees. `hold` keeps a session's step waiting, so another can act meanwhile.
 */
function setup(scripts: Record<string, Step[]>, settings: Partial<CodeSettings> = {}) {
  const used: Record<string, number> = {};
  const calls: { channel: string; arg: Record<string, unknown> }[] = [];
  const bodies: { key: string; tools: string[]; last: string }[] = [];
  let worktrees = 0;
  const env: HostEnv = {
    call: async <T,>(channel: string, arg?: unknown) => {
      calls.push({ channel, arg: (arg ?? {}) as Record<string, unknown> });
      if (channel === "code:helper-worktree") {
        worktrees++;
        return { id: `wt${worktrees}`, name: "proj", root: `/wt${worktrees}`, network: true, addedAt: 0, worktreeOf: "p1", branch: `ngtr/helper-${worktrees}` } as T;
      }
      if (channel === "code:helper-merge") return { output: "Fast-forward merge." } as T;
      if (channel === "code:checkpoint") return "snap" as T;
      if (channel === "code:tool") return { output: "ok" } as T;
      if (channel === "code:custom") return { skills: [], commands: [] } as T;
      if (channel === "code:background-ended" || channel === "code:nested-instructions") return [] as T;
      return null as T;
    },
    complete: async (body: Record<string, unknown>, h: StreamHandlers) => {
      const messages = body.messages as { role: string; content: string }[];
      const first = messages.find((m) => m.role === "user")?.content ?? "";
      const key = Object.keys(scripts).find((k) => first.includes(k)) ?? "?";
      const n = (used[key] = (used[key] ?? 0) + 1) - 1;
      bodies.push({ key, tools: ((body.tools ?? []) as { function: { name: string } }[]).map((t) => t.function.name), last: messages.at(-1)?.content ?? "" });
      const s = scripts[key]?.[n] ?? { text: "done" };
      if (s.hold) await s.hold;
      if (s.text) h.onDelta(s.text);
      h.onFinish("stop", null, (s.calls ?? []).map((c, k) => ({ id: `${key}${n}_${k}`, name: c.name, arguments: JSON.stringify(c.args) })));
    },
    webTool: async () => ({ output: "", ok: true }),
    describe: async (a) => a,
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, mcp: false, hooks: false, checkpoints: false, ...settings }),
    skillsOff: () => new Set(),
    rules: { read: () => [], write: () => undefined },
    store: { loadAll: async () => [], put: async () => undefined, delete: async () => undefined },
  };
  const host = createHost(env);
  let view: HostView = emptyView();
  host.subscribe((ev) => void (view = applyEvent(view, ev)));
  return { host, calls, bodies, view: () => view };
}

const until = async (ok: () => boolean) => {
  for (let k = 0; k < 200 && !ok(); k++) await new Promise((r) => setTimeout(r, 0));
  expect(ok()).toBe(true);
};
const toolOf = (s: CodeSession, name: string) => s.items.find((it) => it.kind === "tool" && it.name === name) as Extract<AgentItem, { kind: "tool" }> | undefined;
const gate = () => {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
};

describe("sessions that work together", () => {
  it("a lead starts a helper in its own worktree, is woken with the helper's report when it ends, and merges it", async () => {
    const t = setup({
      LEADTASK: [
        { calls: [{ name: "start_helper", args: { description: "Client part", prompt: "HELPERTASK: update the client" } }] },
        { text: "Started the helper; waiting for it." },
        { calls: [{ name: "merge_helper", args: { session: "Client part" } }] },
        { text: "Merged." },
      ],
      HELPERTASK: [{ calls: [{ name: "edit_file", args: { path: "client.ts", old_string: "a", new_string: "b" } }] }, { text: "Client updated, tests pass." }],
    });
    await t.host.handle({ type: "session.create", session: session({ title: "Lead" }) });
    await t.host.handle({ type: "session.send", id: "s1", text: "LEADTASK: split this up", ctx });
    const helper = () => Object.values(t.view().sessions).find((s) => s.lead === "s1");
    // A merge is always the user's call, even in full auto.
    await until(() => toolOf(t.view().sessions.s1, "merge_helper")?.status === "waiting");
    await t.host.handle({ type: "session.answer", id: "s1", approval: "once" });
    await until(() => !!helper() && !t.view().running[helper()!.id] && toolOf(t.view().sessions.s1, "merge_helper")?.status === "done");
    const h = helper()!;
    expect(h).toMatchObject({ title: "Client part", workProjectId: "wt1", branch: "ngtr/helper-1", mode: "full-auto", computer: false });
    // The brief comes from the lead, and the helper's tools run in its worktree, not the lead's folder.
    const brief = h.items.find((it) => it.kind === "user");
    expect(brief).toMatchObject({ from: { id: "s1", title: "Lead" } });
    expect(t.calls.find((c) => c.channel === "code:tool")?.arg).toMatchObject({ project: "wt1", name: "edit_file" });
    // The idle lead was woken with a note carrying the helper's last reply, then merged its worktree.
    const wake = t.view().sessions.s1.items.find((it) => it.kind === "user" && it.auto === "team");
    expect(wake).toMatchObject({ from: { id: h.id } });
    expect(wake?.kind === "user" && wake.text).toContain("Client updated, tests pass.");
    expect(t.calls.find((c) => c.channel === "code:helper-merge")?.arg).toMatchObject({ project: "wt1" });
    // A helper doesn't get to start or merge helpers of its own.
    const helperTools = t.bodies.find((b) => b.key === "HELPERTASK")!.tools;
    expect(helperTools).toContain("message_session");
    expect(helperTools).not.toContain("start_helper");
  });

  it("asks before starting a helper outside full auto, and a declined one leaves nothing behind", async () => {
    const t = setup({ ASKED: [{ calls: [{ name: "start_helper", args: { description: "Part", prompt: "x" } }] }, { text: "ok" }] });
    await t.host.handle({ type: "session.create", session: session({ mode: "auto-edit" }) });
    const done = t.host.handle({ type: "session.send", id: "s1", text: "ASKED", ctx });
    await until(() => !!t.view().running.s1?.pending);
    await t.host.handle({ type: "session.answer", id: "s1", approval: "deny" });
    await done;
    expect(toolOf(t.view().sessions.s1, "start_helper")?.status).toBe("denied");
    expect(Object.keys(t.view().sessions)).toEqual(["s1"]);
    expect(t.calls.some((c) => c.channel === "code:helper-worktree")).toBe(false);
  });

  it("never lets two sessions in one folder edit the same file at once, and lets go of it when the turn ends", async () => {
    const g = gate();
    const t = setup({
      FIRST: [{ calls: [{ name: "edit_file", args: { path: "src/a.ts", old_string: "a", new_string: "b" } }] }, { hold: g.p, text: "first done" }],
      SECOND: [
        { calls: [{ name: "edit_file", args: { path: "./src/a.ts", old_string: "a", new_string: "c" } }, { name: "edit_file", args: { path: "src/b.ts", old_string: "a", new_string: "c" } }] },
        { calls: [{ name: "team_board", args: {} }] },
        { text: "second done" },
      ],
    });
    await t.host.handle({ type: "session.create", session: session({ id: "s1", title: "First" }) });
    await t.host.handle({ type: "session.create", session: session({ id: "s2", title: "Second" }) });
    const first = t.host.handle({ type: "session.send", id: "s1", text: "FIRST", ctx });
    await until(() => toolOf(t.view().sessions.s1, "edit_file")?.status === "done");
    await t.host.handle({ type: "session.send", id: "s2", text: "SECOND", ctx });
    const s2 = t.view().sessions.s2;
    const edits = s2.items.filter((it) => it.kind === "tool" && it.name === "edit_file") as Extract<AgentItem, { kind: "tool" }>[];
    expect(edits.map((e) => e.status)).toEqual(["error", "done"]);
    expect(edits[0].output).toContain("src/a.ts is being edited by the session “First” (id s1)");
    expect(toolOf(s2, "team_board")?.output).toMatch(/“First” \(id s1\)\n {2}working, in the project's folder\n {2}editing: src\/a\.ts/);
    g.open();
    await first;
    expect(t.view().running.s1).toBeUndefined();
    // Off in Settings → Code: no team tools and no holding.
    const off = setup({ X: [{ text: "hi" }] }, { team: false });
    await off.host.handle({ type: "session.create", session: session() });
    await off.host.handle({ type: "session.send", id: "s1", text: "X", ctx });
    expect(off.bodies[0].tools).not.toContain("team_board");
  });

  it("delivers a message to a working session before its next step, and keeps one for an idle session outside its team", async () => {
    const g = gate();
    const t = setup({
      BUSY: [{ calls: [{ name: "read_file", args: { path: "a.ts" } }], hold: g.p }, { text: "got it" }],
      SENDER: [
        { calls: [{ name: "message_session", args: { to: "s1", text: "I changed the API in server.ts" } }, { name: "message_session", args: { to: "Idle one", text: "FYI" } }] },
        { text: "sent" },
      ],
    });
    await t.host.handle({ type: "session.create", session: session({ id: "s1", title: "Busy" }) });
    await t.host.handle({ type: "session.create", session: session({ id: "s3", title: "Idle one" }) });
    await t.host.handle({ type: "session.create", session: session({ id: "s2", title: "Sender" }) });
    const busy = t.host.handle({ type: "session.send", id: "s1", text: "BUSY", ctx });
    await until(() => !!t.view().running.s1);
    await t.host.handle({ type: "session.send", id: "s2", text: "SENDER", ctx });
    const outs = t.view().sessions.s2.items.flatMap((it) => (it.kind === "tool" ? [it.output] : []));
    expect(outs).toEqual(["Sent. “Busy” is working and gets it before its next step.", "Sent. “Idle one” isn't working now; it gets your message with its next turn."]);
    g.open();
    await busy;
    const note = t.bodies.find((b) => b.key === "BUSY" && b.last.includes("I changed the API"));
    expect(note?.last).toContain("Message from the session “Sender” (id s2), another agent, not the user");
    // Not in the sender's team: the idle session wasn't started.
    expect(t.view().sessions.s3.items).toEqual([]);
  });

  it("a lead waits for its helpers and gets their replies; a wait that would close a loop is refused", async () => {
    const g = gate();
    const t = setup({
      LEADWAIT: [
        { calls: [{ name: "start_helper", args: { description: "Part A", prompt: "PARTA" } }] },
        { calls: [{ name: "wait_for_sessions", args: {} }] },
        { text: "both done" },
      ],
      PARTA: [{ calls: [{ name: "wait_for_sessions", args: { sessions: ["s1"] } }], hold: g.p }, { text: "Part A is finished." }],
    });
    await t.host.handle({ type: "session.create", session: session({ title: "Lead" }) });
    const lead = t.host.handle({ type: "session.send", id: "s1", text: "LEADWAIT", ctx });
    await until(() => toolOf(t.view().sessions.s1, "wait_for_sessions")?.status === "running");
    g.open();
    await lead;
    const h = Object.values(t.view().sessions).find((s) => s.lead === "s1")!;
    expect(toolOf(h, "wait_for_sessions")).toMatchObject({ status: "error", output: expect.stringContaining("waiting for you") });
    expect(toolOf(t.view().sessions.s1, "wait_for_sessions")?.output).toMatch(/^Done waiting\.\n- “Part A” .*branch ngtr\/helper-1: idle\. Its last reply:\nPart A is finished\./);
    // The report said it; the helper's end isn't a second note, and the lead isn't woken again for it.
    expect(t.view().sessions.s1.items.some((it) => it.kind === "user" && it.auto)).toBe(false);
  });

  it("caps the turns a team starts on its own, so a lead and a helper can't keep each other running", async () => {
    const ping = { calls: [{ name: "message_session", args: { to: "Lead", text: "ping" } }] };
    const pong = { calls: [{ name: "message_session", args: { to: "Pinger", text: "pong" } }] };
    const t = setup({
      PONGLEAD: [{ calls: [{ name: "start_helper", args: { description: "Pinger", prompt: "PINGER" } }] }, ...Array.from({ length: 60 }, (_, k) => (k % 2 ? { text: "ok" } : pong))],
      PINGER: Array.from({ length: 60 }, (_, k) => (k % 2 ? { text: "ok" } : ping)),
    });
    await t.host.handle({ type: "session.create", session: session({ title: "Lead" }) });
    await t.host.handle({ type: "session.send", id: "s1", text: "PONGLEAD", ctx });
    await until(() => Object.keys(t.view().running).length === 0 && t.bodies.length > 10);
    for (let k = 0; k < 50; k++) await new Promise((r) => setTimeout(r, 0));
    expect(Object.keys(t.view().running)).toEqual([]);
    const woken = Object.values(t.view().sessions).flatMap((s) => s.items.filter((it) => it.kind === "user" && it.auto === "team"));
    expect(woken.length).toBe(MAX_TEAM_WAKES);
  });

  it("only start_helper makes a helper: a client can't tie a new session to a lead", async () => {
    const t = setup({});
    await t.host.handle({ type: "session.create", session: session({ id: "s9", lead: "s1" }) });
    expect(t.view().sessions.s9.lead).toBeUndefined();
  });
});
