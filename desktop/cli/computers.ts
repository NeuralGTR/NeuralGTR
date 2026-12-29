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
import { setComputerStore, type ComputerStore } from "@/lib/pairing/anywhere-store";
import { relayOrigin } from "@/lib/pairing/relay-client";
import { textComputerStore } from "@/lib/pairing/saved-computers";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

/** The computers in ngtr's folder. */
export function fileComputerStore(dir: string): ComputerStore {
  const file = path.join(dir, "computers.json");
  return textComputerStore(
    {
      read: () => {
        try {
          return readFileSync(file, "utf8");
        } catch {
          return null;
        }
      },
      write: (text) => (text === null ? rmSync(file, { force: true }) : writeFileSync(file, text, { mode: 0o600 })),
    },
    (relay) => !!relayOrigin(relay),
  );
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
