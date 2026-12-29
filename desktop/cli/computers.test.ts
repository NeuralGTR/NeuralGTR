/**
 * ngtr's side of Local Anywhere (cli/computers.ts): the computers it keeps in its folder, and which relays it reaches.
 * The client itself is the app's, tested end to end in web/src/lib/agent/node/anywhere.test.ts.
 */

import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { joinComputer } from "@/lib/pairing/anywhere-client";
import { keepComputer, keptComputers } from "@/lib/pairing/anywhere-store";
import { exportKey, startPairing } from "@/lib/pairing/channel";

import { fileComputerStore, keepComputersIn } from "./computers";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "ngtr-computers-"));
const ROOM = "abcdefghijklmnopqrstuv";
const newKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);

afterEach(() => vi.unstubAllGlobals());

describe("the computers in ngtr's folder", () => {
  it("keeps one in a private file and reads it back with the same key", async () => {
    const dir = tmp();
    keepComputersIn(dir, "https://neuralgtr.example");
    const key = await newKey();
    await keepComputer({ id: "anywhere0000abcd", name: "Studio", platform: "darwin", models: [{ id: "qwen" }], room: ROOM, key, relay: "https://neuralgtr.example", pairedAt: 1 });
    const file = path.join(dir, "computers.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const [back] = await keptComputers();
    expect(back).toMatchObject({ name: "Studio", relay: "https://neuralgtr.example", models: [{ id: "qwen" }] });
    expect(await exportKey(back.key)).toBe(await exportKey(key));
    await fileComputerStore(dir).delete(back.id);
    expect(await keptComputers()).toEqual([]);
    expect(() => readFileSync(file)).toThrow();
  });

  it("leaves out entries it can't use", async () => {
    const dir = tmp();
    const good = { id: "anywhere0000abcd", name: "Studio", platform: "linux", models: [], room: ROOM, key: await exportKey(await newKey()), relay: "https://relay.example", pairedAt: 1 };
    writeFileSync(
      path.join(dir, "computers.json"),
      JSON.stringify([good, { ...good, id: "b", relay: "http://relay.example" }, { ...good, id: "c", room: "short" }, { ...good, id: "d", key: 5 }, "junk"]),
    );
    expect((await fileComputerStore(dir).list()).map((c) => c.id)).toEqual(["anywhere0000abcd"]);
  });
});

describe("the relays ngtr reaches", () => {
  it.each([
    ["a link's own site", "https://other.example", "https://neuralgtr.example", "https://other.example"],
    ["the account's computers: the server's relay", null, "https://neuralgtr.example", "https://neuralgtr.example"],
    ["a dev server on this computer", "http://localhost:3000", "https://neuralgtr.example", "http://localhost:3000"],
  ])("%s", async (_n, site, server, relay) => {
    keepComputersIn(tmp(), server);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      throw new TypeError("offline");
    });
    const { offer } = await startPairing();
    await expect(joinComputer(offer, null, () => undefined, site)).rejects.toThrow();
    expect(asked[0]).toBe(`${relay}/api/relay/${offer.room}?as=phone`);
  });

  it.each([
    ["plain http to another machine", "http://relay.example", "https://neuralgtr.example", "This link is for http://relay.example"],
    ["the account's computers on a server that isn't one", null, "http://neuralgtr.example", "isn’t set up to reach your computers"],
  ])("refuses %s before sending anything", async (_n, site, server, words) => {
    keepComputersIn(tmp(), server);
    const sent = vi.fn();
    vi.stubGlobal("fetch", sent);
    await expect(joinComputer((await startPairing()).offer, null, () => undefined, site)).rejects.toThrow(words);
    expect(sent).not.toHaveBeenCalled();
  });
});
