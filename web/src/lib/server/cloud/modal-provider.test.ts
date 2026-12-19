import { describe, expect, it } from "vitest";

import { encodeInvitation } from "@/lib/cloud/protocol";
import { RUN_MS } from "@/lib/cloud/worker-tools";
import { ProviderError, type SandboxSpec } from "@/lib/cloud/provider";

import { HOUR_MICROS, ModalProvider, RESOURCES, START_SCRIPT, sandboxPlan } from "./modal-provider";

// What a Modal sandbox is made with (docs/product/cloud-coding.md#modal): no call reaches Modal here.

const NOW = 1_800_000_000_000;
const id = "run_" + "a".repeat(22);
const invite = (origin = "https://neuralgtr.example") =>
  encodeInvitation({ v: 1, run: id, session: "b".repeat(22), origin, room: "c".repeat(22), key: "d".repeat(43), commit: "e".repeat(40), expiresAt: NOW + RUN_MS });
const spec = (o: Partial<SandboxSpec> = {}): SandboxSpec => ({
  id,
  repo: "https://github.com/example/project",
  commit: "e".repeat(40),
  expiresAt: NOW + RUN_MS,
  invite: invite(),
  ...o,
});

describe("the Modal sandbox's plan", () => {
  it("passes the repository and commit as arguments, never in the script's text", () => {
    const p = sandboxPlan(spec({ repo: "https://github.com/a/b;rm -rf" }), NOW);
    expect(p.command.slice(0, 4)).toEqual(["sh", "-c", START_SCRIPT, "sh"]);
    expect(p.command.slice(4)).toEqual(["https://github.com/a/b;rm -rf", "e".repeat(40)]);
    expect(START_SCRIPT).not.toContain("github");
  });

  it("drops the invitation from the environment before the worker starts", () => {
    const lines = START_SCRIPT.split("\n");
    expect(lines.indexOf("unset NGTR_INVITE")).toBeGreaterThan(-1);
    expect(lines.indexOf("unset NGTR_INVITE")).toBeLessThan(lines.findIndex((l) => l.includes("cloud-worker")));
    expect(lines[0]).toBe("set -eu");
  });

  it.each([
    ["the repository's host and the relay's", spec(), ["github.com", "neuralgtr.example"]],
    ["one host once when they're the same", spec({ repo: "https://neuralgtr.example/x/y" }), ["neuralgtr.example"]],
    ["the relay's host without its port", spec({ invite: invite("https://relay.example:8443") }), ["github.com", "relay.example"]],
  ])("lets the network reach only %s", (_, s, hosts) => {
    expect(sandboxPlan(s, NOW).hosts).toEqual(hosts);
  });

  it("has Modal end it at the run's expiry", () => {
    expect(sandboxPlan(spec(), NOW).timeoutMs).toBe(RUN_MS);
    expect(sandboxPlan(spec(), NOW + 60_000).timeoutMs).toBe(RUN_MS - 60_000);
  });

  it.each([
    ["a bad invitation", spec({ invite: "nope" }), NOW],
    ["a run that expires within a minute", spec(), NOW + RUN_MS - 30_000],
  ])("refuses %s", (_, s, now) => {
    expect(() => sandboxPlan(s, now)).toThrow(ProviderError);
  });

  // Modal refuses a limit with no request, or a request above its limit, so every sandbox would fail to start.
  it("asks for CPU and memory with each limit, never above it", () => {
    expect(RESOURCES.cpu).toBeGreaterThan(0);
    expect(RESOURCES.cpu).toBeLessThanOrEqual(RESOURCES.cpuLimit);
    expect(RESOURCES.memoryMiB).toBeGreaterThan(0);
    expect(RESOURCES.memoryMiB).toBeLessThanOrEqual(RESOURCES.memoryLimitMiB);
  });

  it("quotes at the sandbox's hard limits, rounding up", () => {
    const p = new ModalProvider("1.2.3");
    expect(p.quote(3_600_000)).toBe(HOUR_MICROS);
    expect(p.quote(RUN_MS)).toBe(Math.ceil(HOUR_MICROS / 2));
    expect(p.quote(0)).toBe(0);
    // One core and 1 GiB at Modal's Sandbox prices.
    expect(HOUR_MICROS).toBe(165_900);
  });
});
