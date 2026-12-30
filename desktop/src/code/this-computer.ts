/**
 * This computer as the account knows it: a random id made once and the computer's name. It lists itself under them for
 * browsers to pair through (docs/product/remote.md#pairing-through-your-account), and its synced Code sessions carry
 * them (docs/product/sync.md#code-sessions), so the web app can tell which computer runs a session and whether it's on.
 */

import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import { app } from "../app-host/system.js";

const computerIdFile = () => path.join(app.getPath("userData"), "computer-id.txt");

export function computerId(): string {
  try {
    const id = readFileSync(computerIdFile(), "utf8").trim();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(id)) return id;
  } catch {
    // made below
  }
  const id = randomBytes(16).toString("base64url");
  writeFileSync(computerIdFile(), id);
  return id;
}

export const computerName = () => hostname().replace(/\.local$/, "").slice(0, 60);
