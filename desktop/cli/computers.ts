/**
 * ngtr as the device that uses another computer's local models (Local Anywhere,
 * docs/product/local-anywhere.md#on-the-other-device). The client is the app's own (web/src/lib/pairing/anywhere-client.ts);
 * here is only what a terminal program does differently from a page: the computers and their keys kept in a file of
 * ngtr's (0600, like account.json), and every relay reached directly, since ngtr isn't held to one site.
 */

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import { setAnywhereReach } from "@/lib/pairing/anywhere-client";
import { setComputerStore, type ComputerStore, type KeptComputer } from "@/lib/pairing/anywhere-store";
import { exportKey, importKey, isRoom } from "@/lib/pairing/channel";
import { relayOrigin } from "@/lib/pairing/relay-client";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

type Saved = Omit<KeptComputer, "key"> & { key: string };

const computersPath = (dir: string) => path.join(dir, "computers.json");

function read(dir: string): Saved[] {
  try {
    const list = JSON.parse(readFileSync(computersPath(dir), "utf8")) as unknown;
    return Array.isArray(list)
      ? list.filter(
          (c): c is Saved =>
            !!c && typeof c.id === "string" && typeof c.name === "string" && typeof c.key === "string" && isRoom(c.room) && typeof c.relay === "string" && !!relayOrigin(c.relay) && Array.isArray(c.models),
        )
      : [];
  } catch {
    return [];
  }
}

function write(dir: string, list: Saved[]): void {
  if (list.length) writeFileSync(computersPath(dir), `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  else rmSync(computersPath(dir), { force: true });
}

/** The computers in ngtr's folder. Their keys are imported extractable, so a computer can be saved again. */
export function fileComputerStore(dir: string): ComputerStore {
  const load = async (c: Saved): Promise<KeptComputer> => ({ ...c, key: await importKey(c.key, true) });
  return {
    list: () => Promise.all(read(dir).map(load)),
    get: async (id) => {
      const c = read(dir).find((x) => x.id === id);
      return c ? load(c) : undefined;
    },
    put: async (c) => write(dir, [...read(dir).filter((x) => x.id !== c.id), { ...c, key: await exportKey(c.key) }]),
    delete: async (id) => write(dir, read(dir).filter((x) => x.id !== id)),
  };
}

/**
 * Puts ngtr's store and reach in. `server`: the NeuralGTR server ngtr uses, whose relay the account's computers listen on;
 * a pasted link's own site otherwise.
 */
export function keepComputersIn(dir: string, server: string): void {
  setComputerStore(fileComputerStore(dir));
  const own = relayOrigin(server);
  setAnywhereReach({
    extractable: true,
    name: () => translator("common", ngtrLocale)("device.on", { browser: "ngtr", os: hostname().replace(/\.local$/, "").slice(0, 40) }),
    relayFor: async (site) => (site === null ? own : relayOrigin(site)),
  });
}
