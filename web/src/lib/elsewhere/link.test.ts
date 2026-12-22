import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { emptyView, PROTOCOL } from "@/lib/agent/protocol";

/** The desktop app's bridge, as the preload gives it to the page; the test plays the main process. */
const events = new Map<string, (d: unknown) => void>();
const here = { ...emptyView(), seq: 3 };
const calls: [string, unknown][] = [];
const target = { kind: "ssh", host: "devbox" } as const;
const state = (s: object) => events.get("elsewhere:state")?.({ target, state: { attempt: 1, ...s } });
const message = (m: object) => events.get("elsewhere:message")?.(m);
const sent = () => calls.filter(([c]) => c === "elsewhere:send").map(([, a]) => (a as { message: { t: string; id: number; since?: number; channel?: string } }).message);
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  events.clear();
  vi.stubGlobal("window", {
    neuralgtrDesktop: {
      platform: "darwin",
      call: async (c: string, a: unknown) => (calls.push([c, a]), { ok: true, value: c === "code:projects" ? [] : c === "agent:snapshot" ? here : true }),
      on: (c: string, fn: (d: unknown) => void) => (events.set(c, fn), () => events.delete(c)),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  });
});
afterEach(async () => {
  await settle();
  vi.unstubAllGlobals();
});

async function goLive(instance: string) {
  state({ status: "live", link: 1 });
  message({ t: "hello", protocol: PROTOCOL, instance });
  await settle();
  const sub = sent().findLast((m) => m.t === "subscribe")!;
  message({ t: "reply", id: sub.id, ok: true, value: { snapshot: { ...emptyView(), seq: 7 } } });
  await settle();
  const info = sent().findLast((m) => m.channel === "code:info");
  if (info) message({ t: "reply", id: info.id, ok: true, value: { platform: "linux" } });
  await settle();
  return sub;
}

it("switches Code to the other computer once it answers, and back", async () => {
  const link = await import("./link");
  const desktop = await import("@/lib/desktop/desktop-bridge");
  await link.connectTo(target);
  expect(desktop.isRemoteCode()).toBe(false);
  await goLive("one");
  expect(desktop.isRemoteCode()).toBe(true);
  expect(desktop.codeBridge()?.platform).toBe("linux");
  link.comeBack();
  expect(desktop.isRemoteCode()).toBe(false);
  expect(calls.at(-1)?.[0]).toBe("elsewhere:close");
});

it("stays through a drop and catches up, or starts over with a host that started again", async () => {
  const link = await import("./link");
  const desktop = await import("@/lib/desktop/desktop-bridge");
  await link.connectTo(target);
  await goLive("one");
  state({ status: "lost", tries: 1, wait: 1000, trouble: "unreachable", detail: "" });
  expect(desktop.isRemoteCode()).toBe(true);
  expect((await goLive("one")).since).toBe(7);
  state({ status: "lost", tries: 1, wait: 1000, trouble: "unreachable", detail: "" });
  expect((await goLive("two")).since).toBe(0);
  // A changed host key: nothing goes there any more.
  state({ status: "failed", trouble: "host-key-changed", detail: "" });
  expect(desktop.isRemoteCode()).toBe(false);
});

it("keeps this computer's sessions apart from the other one's, and shows them again after coming back", async () => {
  const link = await import("./link");
  const { codeView, loadSessions } = await import("@/lib/agent/sessions");
  await loadSessions();
  const session = (id: string) => ({ type: "session.put", session: { id, projectId: "p", title: id, createdAt: 1, updatedAt: 1, items: [], todos: [], mode: "ask", model: "m" } });
  events.get("agent:event")!(session("here-1"));
  expect(Object.keys(codeView().sessions)).toEqual(["here-1"]);
  await link.connectTo(target);
  await goLive("one");
  events.get("agent:event")!(session("here-2"));
  events.get("agent:reset")!(null);
  await settle();
  expect(codeView()).toMatchObject({ seq: 7, sessions: {} });
  link.comeBack();
  // Sent while the snapshot is on its way: applied on top of it.
  events.get("agent:event")!(session("here-3"));
  await vi.waitFor(() => expect(codeView().loaded).toBe(true));
  expect(Object.keys(codeView().sessions)).toEqual(["here-3"]);
});
