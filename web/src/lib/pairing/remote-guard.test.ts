import { describe, expect, it } from "vitest";

import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import type { RunContext } from "@/lib/agent/protocol";

import { accessOf, commandsFor } from "./pairing";
import { guardCommand, keepLocal, KEPT_LOCAL, keepShown, NOT_SHOWN } from "./remote-guard";

const project: CodeProject = { id: "p1", name: "proj", root: "/proj", network: true, addedAt: 0, sandbox: true };
const ctx: RunContext = { project, model: "m", contextTokens: 1000, sandbox: false, platform: "darwin" };
const noneLocal = () => false;

describe("the computer's check of a remote command's run context", () => {
  it.each([
    ["sandbox on when the computer can and the project has it", { sandbox: true }, { ...project }, true],
    ["sandbox off when the computer can't sandbox", { sandbox: false }, { ...project }, false],
    ["sandbox off when the project has it off, whatever the device says", { sandbox: true }, { ...project, sandbox: false }, false],
  ])("%s", (_n, info, stored, sandbox) => {
    const out = guardCommand({ type: "session.send", id: "s1", text: "go", ctx: { ...ctx, sandbox: !sandbox } }, { projects: [stored], sandbox: info.sandbox, platform: "linux" }, noneLocal);
    expect(out.type === "session.send" && out.ctx).toMatchObject({ sandbox, platform: "linux", project: stored });
  });

  it("takes the project's folder from the computer and drops extra fields", () => {
    const out = guardCommand(
      { type: "session.approve-plan", id: "s1", ctx: { ...ctx, project: { ...project, root: "/" }, extra: { anything: 1 } } },
      { projects: [project], sandbox: true, platform: "darwin" },
      noneLocal,
    );
    expect(out.type === "session.approve-plan" && out.ctx.project.root).toBe("/proj");
    expect(out.type === "session.approve-plan" && "extra" in out.ctx).toBe(false);
  });

  it("resolves a rewind's project on the computer", () => {
    expect(() => guardCommand({ type: "session.rewind", id: "s1", itemId: "i", project: { ...project, id: "x" } }, { projects: [project], sandbox: true, platform: "darwin" }, noneLocal)).toThrow(/isn't on this computer/);
  });
});

describe("sessions kept to the computer", () => {
  const local = (id: string) => id === "kept";
  it.each([
    ["steering it", { type: "session.steer", id: "kept", text: "go" }],
    ["answering for it", { type: "session.answer", id: "kept", approval: { kind: "allow" } }],
    ["stopping it", { type: "session.stop", id: "kept" }],
    ["stopping one of its subagents", { type: "session.stop-subagent", id: "kept", toolId: "t" }],
    ["deleting it", { type: "session.delete", id: "kept" }],
  ] as const)("refuses %s, from a device of any access", (_n, cmd) => {
    expect(() => keepLocal(cmd as never, local)).toThrow(KEPT_LOCAL);
  });

  it("lets a device reach other sessions, but never change where one shows", () => {
    const steer = { type: "session.steer" as const, id: "other", text: "go" };
    expect(keepLocal(steer, local)).toBe(steer);
    expect(() => keepLocal({ type: "session.set", id: "other", set: { local: true } }, local)).toThrow(/Only the computer/);
  });
});

describe("a paired device's yes", () => {
  const view = (args: Record<string, unknown>, script = false) => {
    const call = { kind: "tool", id: "t", callId: "t", name: "delete_file", args, status: "waiting", output: "" };
    const items = script ? [{ ...call, id: "s", name: "run_script", args: { script: "x" }, sub: [call] }] : [call];
    return { sessions: { s1: { items } }, running: { s1: { pending: { toolId: script ? "s" : "t", ask: "q2" }, queue: [] } } } as never;
  };
  const yes = { type: "session.answer" as const, id: "s1", ask: "q2", approval: "once" as const, whole: true };

  it.each<[string, object, Record<string, unknown>, boolean, boolean]>([
    ["to a call it showed whole", {}, { path: "a" }, false, true],
    ["to one inside a script", {}, { path: "a" }, true, true],
    ["from a page that doesn't say what it showed", { whole: undefined }, { path: "a" }, false, false],
    ["for good, from such a page", { whole: undefined, approval: "always" }, { path: "a" }, false, false],
    ["that says so in another way", { whole: "yes" }, { path: "a" }, false, false],
    ["that names no question", { ask: undefined }, { path: "a" }, false, false],
    ["to a call no device can show", {}, {}, false, false],
    ["to such a call inside a script", {}, {}, true, false],
  ])("%s", (_n, change, args, script, taken) => {
    const cmd = { ...yes, ...change } as never;
    if (taken) expect(keepShown(cmd, view(args, script))).toBe(cmd);
    else expect(() => keepShown(cmd, view(args, script))).toThrow(NOT_SHOWN);
  });

  it("isn't needed for a no, and one for another question goes on to the host, which drops it", () => {
    for (const cmd of [{ ...yes, approval: "deny" as const, whole: undefined }, { ...yes, ask: "q1" }, { type: "session.stop" as const, id: "s1" }]) expect(keepShown(cmd, view({}))).toBe(cmd);
  });

  it("is needed too while nothing waits, as something may by the time the host has it", () => {
    const quiet = { sessions: {}, running: {} };
    expect(keepShown(yes, quiet)).toBe(yes);
    for (const cmd of [{ ...yes, ask: undefined }, { ...yes, whole: undefined }]) expect(() => keepShown(cmd, quiet)).toThrow(NOT_SHOWN);
  });
});

describe("access levels", () => {
  it.each([
    [{ access: "full" as const }, "full"],
    [{ access: "watch" as const }, "watch"],
    // Saved before access levels:
    [{ canAct: true } as never, "steer"],
    [{ canAct: false } as never, "watch"],
    [{ access: "admin" } as never, "watch"],
  ])("%j -> %s", (p, want) => {
    expect(accessOf(p)).toBe(want);
  });

  it("each level allows what it says and no more", () => {
    expect([...commandsFor("watch")]).toEqual([]);
    expect([...commandsFor("steer")].sort()).toEqual(["session.answer", "session.steer", "session.stop"]);
    expect(commandsFor("full").has("session.send")).toBe(true);
    expect(commandsFor("full").has("sessions.import")).toBe(false);
    expect(commandsFor("full").has("automation.save")).toBe(false);
  });
});
