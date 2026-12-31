// @vitest-environment node
/** Code on another computer, through the window's calls. The far side is the real `serveHost`; only the wire is stood in for. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentHost } from "@/lib/agent/host";
import type { HostEvent } from "@/lib/agent/protocol";
import { serveHost, type Connection } from "@/lib/agent/wire";

import { appCalls } from "./calls";
import { BrowserWindow, ipcMain, onWindowMessage } from "./system";
import { inPlace, openElsewhere, type Place } from "./elsewhere";
import type { codeSettingsIn } from "./settings";

const devbox = { kind: "ssh", host: "me@devbox" } as const;
let here: [string, unknown][] = [];
let asked: [string, unknown][] = [];
let commands: unknown[] = [];
let far: Connection | null = null;
let emit: (ev: HostEvent) => void = () => undefined;
let places: Place[] = [];
let events: unknown[] = [];
let restarts = 0;
let call: ReturnType<typeof appCalls>;
let elsewhere: ReturnType<typeof openElsewhere>;

const say = (channel: string, data: unknown) => BrowserWindow.getAllWindows()[0].webContents.send(channel, data);
const state = (status: string, more = {}) => say("elsewhere:state", { target: devbox, state: { status, attempt: 1, ...more } });
const settled = () => new Promise((r) => setTimeout(r, 0));
const farHost = {
  load: async () => undefined,
  since: () => null,
  snapshot: () => ({ loaded: true, sessions: { there: { id: "there" } }, running: {}, automations: [], seq: 7 }),
  subscribe: (fn: (ev: HostEvent) => void) => ((emit = fn), () => (emit = () => undefined)),
  handle: async (cmd: unknown) => void commands.push(cmd),
} as unknown as AgentHost;
/** The connection comes up, and the agent there says hello. */
async function up() {
  state("live", { link: 1 });
  far = serveHost(farHost, (m) => say("elsewhere:message", JSON.parse(JSON.stringify(m))), {
    call: async (channel, arg) => {
      asked.push([channel, arg]);
      if (channel === "code:custom") return { skills: [], commands: [{ name: "ship", description: "Ships", source: "project" }] };
      if (channel === "code:commit") throw new Error("Nothing to commit there.");
      return `there ${channel}`;
    },
  });
  await settled();
}

const channels = ["code:projects", "code:custom", "code:reveal", "code:terminal-open", "code:new-scratch", "code:plugins", "agent:snapshot", "agent:command", "elsewhere:look", "elsewhere:close", "elsewhere:close-folder", "code:remove-project"];
beforeEach(async () => {
  far = null;
  here = [];
  asked = [];
  commands = [];
  places = [];
  events = [];
  for (const c of channels) ipcMain.handle(c, async (_e, arg) => (here.push([c, arg]), { ok: true, value: `here ${c}` }));
  ipcMain.handle("elsewhere:connect", async () => ({ ok: true, value: {} }));
  ipcMain.handle("elsewhere:send", async (_e, a) => (far?.receive((a as { message: unknown }).message), { ok: true, value: true }));
  const settings = { get: () => ({ skillsOff: [], rules: {} }), change: vi.fn() } as unknown as ReturnType<typeof codeSettingsIn>;
  elsewhere = openElsewhere({ notice: (_c, p) => void places.push(p as Place), event: (ev) => void events.push(ev), restarted: () => void restarts++ });
  call = appCalls(settings, () => ({ server: null, language: null, locale: "en" }), () => undefined, { calls: {} } as never, elsewhere);
  onWindowMessage((c, d) => void elsewhere.told(c, d));
  await call("elsewhere:close", {});
  here = [];
  places = [];
  restarts = 0;
});

describe("Code on another computer", () => {
  it("goes there once the agent answers, and comes back", async () => {
    expect(await call("code:projects", {})).toBe("here code:projects");
    await call("elsewhere:connect", { target: devbox });
    expect(places.at(-1)).toMatchObject({ name: "devbox", on: false, link: { status: "idle" } });
    state("looking");
    // Until the agent there answered, it is this computer's Code.
    expect(await call("code:projects", {})).toBe("here code:projects");
    expect(restarts).toBe(0);
    await up();
    expect(places.at(-1)).toMatchObject({ on: true, link: { status: "live" } });
    expect(restarts).toBe(1);
    expect(await call("code:projects", {})).toBe("there code:projects");
    expect(await inPlace("agent:snapshot", {})).toMatchObject({ seq: 7, sessions: { there: {} } });
    await inPlace("agent:command", { type: "session.stop", id: "there" });
    expect(commands).toEqual([{ type: "session.stop", id: "there" }]);
    emit({ seq: 8, type: "automations.changed" } as unknown as HostEvent);
    expect(events).toEqual([{ seq: 8, type: "automations.changed" }]);
    await expect(call("code:commit", { project: "p" })).rejects.toThrow("Nothing to commit there.");
    here = [];
    await call("elsewhere:close", {});
    expect(here).toEqual([["elsewhere:close", {}]]);
    expect(places.at(-1)).toEqual({ target: null, name: "", link: null, on: false });
    expect(restarts).toBe(2);
    expect(await call("code:projects", {})).toBe("here code:projects");
  });

  it("asks this computer for nothing about a project there", async () => {
    await call("elsewhere:connect", { target: devbox });
    await up();
    here = [];
    for (const channel of ["code:reveal", "code:terminal-open", "code:new-scratch", "app:rules", "app:preview", "app:frame-open"]) await expect(call(channel, { project: "p" }), channel).rejects.toThrow("only works for projects on this computer");
    expect(here).toEqual([]);
    // The slash menu is the other computer's project's, and the skills in Settings are still the user's own here.
    expect(JSON.stringify(await call("app:commands", { project: "p" }))).toContain('"ship"');
    expect(asked).toEqual([["code:custom", { project: "p" }]]);
    expect(await call("code:custom", {})).toBe("here code:custom");
    expect(await call("code:plugins", {})).toBe("here code:plugins");
  });

  it("removes a project there by closing its folder there, and leaves this computer's projects alone", async () => {
    await call("code:remove-project", { project: "p" });
    expect(here).toEqual([["code:remove-project", { project: "p" }]]);
    await call("elsewhere:connect", { target: devbox });
    await up();
    here = [];
    await call("code:remove-project", { project: "p" });
    expect(here).toEqual([["elsewhere:close-folder", { project: "p" }]]);
  });

  it("fails what waits when the connection drops, and reads all of it again after", async () => {
    await call("elsewhere:connect", { target: devbox });
    await up();
    far = null;
    const lost = call("code:projects", {});
    state("lost", { tries: 1, wait: 1000, trouble: "unreachable", detail: "" });
    await expect(lost).rejects.toThrow("was lost");
    await expect(call("code:projects", {})).rejects.toThrow("was lost");
    expect(places.at(-1)).toMatchObject({ on: true });
    await up();
    expect(restarts).toBe(2);
    expect(await call("code:projects", {})).toBe("there code:projects");
  });

  it("shows this computer again when it can't come back, with the reason", async () => {
    await call("elsewhere:connect", { target: devbox });
    await up();
    state("failed", { trouble: "host-key-changed", detail: "x" });
    expect(places.at(-1)).toMatchObject({ on: false, name: "devbox", link: { trouble: "host-key-changed" } });
    expect(await call("code:projects", {})).toBe("here code:projects");
  });

  it("takes no word from a computer it left, no odd address, and no message of the window's own", async () => {
    await expect(call("elsewhere:connect", { target: { kind: "ssh", host: "-oProxyCommand=x" } })).rejects.toThrow("isn't a computer");
    await expect(call("elsewhere:send", { message: {} })).rejects.toThrow("can't do that");
    await call("elsewhere:connect", { target: devbox });
    await call("elsewhere:close", {});
    const before = places.length;
    await up();
    expect(places).toHaveLength(before);
    expect(await call("code:projects", {})).toBe("here code:projects");
  });
});
