import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeProvider } from "./fake-provider";
import type { SandboxSpec } from "./provider";

// The contract every provider keeps (lib/cloud/provider.ts), checked on the fake the other tests rely on.

const spec = (id = "run-1", minutes = 30): SandboxSpec => ({
  id,
  repo: "https://github.com/example/project",
  commit: "a".repeat(40),
  expiresAt: Date.now() + minutes * 60_000,
  invite: "invite",
});
const signal = () => new AbortController().signal;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the fake provider", () => {
  it("creates, reports and deletes a sandbox", async () => {
    const p = new FakeProvider();
    await p.create(spec(), signal());
    expect(await p.status("run-1")).toBe("running");
    expect(p.spec("run-1")?.invite).toBe("invite");
    await p.delete("run-1");
    expect(await p.status("run-1")).toBe("gone");
    expect(p.alive()).toEqual([]);
  });

  it("ends a sandbox at its expiry by itself", async () => {
    const p = new FakeProvider();
    await p.create(spec("run-1", 30), signal());
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(await p.status("run-1")).toBe("running");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await p.status("run-1")).toBe("gone");
  });

  it("takes a delete twice, and a delete of one never made, without an error", async () => {
    const p = new FakeProvider();
    await p.create(spec(), signal());
    await p.delete("run-1");
    await expect(p.delete("run-1")).resolves.toBeUndefined();
    await expect(p.delete("never")).resolves.toBeUndefined();
    expect(p.alive()).toEqual([]);
  });

  it("leaves nothing behind when a create that failed halfway is followed by delete", async () => {
    const p = new FakeProvider();
    p.fault("create", "halfway");
    await expect(p.create(spec(), signal())).rejects.toThrow();
    expect(p.alive()).toEqual(["run-1"]);
    await p.delete("run-1");
    expect(p.alive()).toEqual([]);
  });

  it("makes nothing when a create fails before it starts", async () => {
    const p = new FakeProvider();
    p.fault("create", "fail");
    await expect(p.create(spec(), signal())).rejects.toThrow();
    expect(p.alive()).toEqual([]);
  });

  it("hangs a create until it is aborted, and makes nothing", async () => {
    const p = new FakeProvider();
    p.fault("create", "hang");
    const abort = new AbortController();
    const created = p.create(spec(), abort.signal);
    abort.abort();
    await expect(created).rejects.toThrow();
    expect(p.alive()).toEqual([]);
  });

  it("fails a status or delete when told to, once", async () => {
    const p = new FakeProvider();
    await p.create(spec(), signal());
    p.fault("status", "fail");
    p.fault("delete", "fail");
    await expect(p.status("run-1")).rejects.toThrow();
    await expect(p.delete("run-1")).rejects.toThrow();
    await p.delete("run-1");
    expect(await p.status("run-1")).toBe("gone");
  });

  it("quotes by the started minute", () => {
    const p = new FakeProvider(300);
    expect(p.quote(30 * 60_000)).toBe(9_000);
    expect(p.quote(61_000)).toBe(600);
  });
});
