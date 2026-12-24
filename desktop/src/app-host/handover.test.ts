/** The native app's side as its window calls it; the Electron app's end is the real one, with a made-up source. */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { doorFolder, openDoor } from "../handover/door";
import { jsonItem, type Source } from "../handover/format";
import { give } from "../handover/give";
import { handedOver } from "../handover/merge";
import { staged } from "../handover/staging";

import { addHandedOver, openHandover, type HandoverState } from "./handover";

let base: string, data: string, electronData: string, home: string;
let told: HandoverState[], restarts: number, busy: boolean;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-nh-"));
  [data, electronData, home] = ["native", "electron", "home"].map((n) => path.join(base, n));
  mkdirSync(electronData);
  [told, restarts, busy] = [[], 0, false];
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const open = (more: Partial<Parameters<typeof openHandover>[0]> = {}) => openHandover({ data, electronData, home, failed: null, notice: (_c, d) => void told.push(d as HandoverState), busy: async () => busy, restart: () => restarts++, on: true, ...more }).calls;
const source = (): Source => ({
  count: 1,
  missed: [],
  again: [{ what: "account", name: "" }],
  items: (async function* () {
    yield jsonItem("code", "project/p1", { id: "p1", name: "One", root: path.join(base, "one") });
  })(),
});
const electronGives = async () => {
  const door = await openDoor(doorFolder(home));
  const { socket, lines } = await door.opened;
  await give(socket, lines, source(), new AbortController().signal);
};

it("brings the data over, waits for what is running, and shows the result until it was read", async () => {
  const app = open();
  expect(app["handover:state"]()).toEqual({ status: "ready", offer: true, before: false });
  busy = true;
  expect(app["handover:start"]()).toMatchObject({ status: "waiting" });
  await electronGives();
  await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "adding", waits: true }));
  expect(restarts).toBe(0);
  busy = false;
  await vi.waitFor(() => expect(restarts).toBe(1), 3000);
  // It is being added: that has no halfway.
  expect(app["handover:stop"]()).toEqual({ status: "adding", waits: false });
  expect(existsSync(path.join(data, "code-projects.json"))).toBe(false);

  expect(await addHandedOver(data)).toBeNull();
  const next = open();
  expect(next["handover:state"]()).toEqual({ status: "done", result: { added: [{ kind: "code", count: 1 }], already: [], skipped: [], again: [{ what: "account", name: "" }] } });
  expect(next["handover:seen"]()).toEqual({ status: "ready", offer: false, before: true });
  expect(open()["handover:state"]()).toEqual({ status: "ready", offer: false, before: true });
});

it("goes back to where it was when the user stops it", async () => {
  const app = open();
  app["handover:start"]();
  expect(app["handover:stop"]()).toEqual({ status: "ready", offer: false, before: false });
  await new Promise((r) => setTimeout(r, 50));
  expect(told.map((s) => s.status)).toEqual(["waiting", "ready"]);
});

it("can be stopped while a reply is written, and leaves nothing", async () => {
  const app = open();
  busy = true;
  app["handover:start"]();
  await electronGives();
  await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "adding", waits: true }));
  expect(app["handover:stop"]()).toMatchObject({ status: "ready" });
  await vi.waitFor(() => expect(staged(data)).toBeNull(), 3000);
  expect(restarts).toBe(0);
});

it("is offered by itself until the user answers it", () => {
  const app = open();
  expect(app["handover:later"]()).toEqual({ status: "ready", offer: false, before: false });
  expect(open()["handover:state"]()).toEqual({ status: "ready", offer: false, before: false });
});

it("isn't there without the flag", () => {
  expect(open({ on: undefined })["handover:start"]()).toEqual({ status: "off" });
});

it("says when the app was closed before everything was here", async () => {
  mkdirSync(path.join(data, "handover"), { recursive: true });
  writeFileSync(path.join(data, "handover", "0"), "half");
  expect(await addHandedOver(data)).toBe("closed");
  expect(existsSync(path.join(data, "handover"))).toBe(false);
  expect(await addHandedOver(data)).toBeNull();
});

it("offers nothing without the Electron app's data", () => {
  const app = open({ electronData: path.join(base, "nowhere") });
  expect(app["handover:start"]()).toEqual({ status: "off" });
  expect(told).toEqual([]);
});

it("keeps what came when it can't be added, says so, and adds it at the next start", async () => {
  const app = open();
  app["handover:start"]();
  await electronGives();
  await vi.waitFor(() => expect(restarts).toBe(1));
  // A file of the app's own that it can't read isn't replaced.
  const projects = path.join(data, "code-projects.json");
  mkdirSync(projects);
  expect(await addHandedOver(data)).toBe("other");
  expect(open({ failed: "other" })["handover:state"]()).toEqual({ status: "failed", why: "other" });
  expect(staged(data)).not.toBeNull();
  expect(handedOver(data)).toBeNull();
  rmSync(projects, { recursive: true });
  expect(await addHandedOver(data)).toBeNull();
  expect(JSON.parse(readFileSync(projects, "utf8"))).toMatchObject([{ id: "p1" }]);
});
