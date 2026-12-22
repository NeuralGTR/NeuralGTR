import { describe, expect, it } from "vitest";

import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import type { RunContext } from "@/lib/agent/protocol";

import { accessOf, commandsFor } from "./pairing";
import { guardCommand, keepLocal, KEPT_LOCAL } from "./remote-guard";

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
