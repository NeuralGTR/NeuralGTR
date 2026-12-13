/**
 * OAuth sign-ins to remote MCP servers (docs/product/desktop.md#signing-in-to-mcp-servers): the requests, the browser
 * and the stored tokens. The flow itself is in mcp-oauth.ts (shared with ngtr), the rules in mcp-auth-rules.ts.
 *
 * Signing in is something the user starts (Sign in next to the server in Settings or the Inspector), never a page or
 * the agent: the app listens on a random loopback port, opens the server's sign-in page in the browser, and trades the
 * code it comes back with (and the PKCE verifier) for tokens. Tokens are kept encrypted with the system keychain
 * (safeStorage) in `mcp-auth.json` in the app's data folder, one entry per server address, never sent to the page,
 * and refreshed when they expire, so a server stays signed in across restarts until you sign out.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, shell } from "electron";

import { keychainAvailable, seal, unseal } from "../keychain.js";
import { oauth, type Entry } from "./mcp-oauth.js";
import { ToolError } from "./rules.js";

const file = () => path.join(app.getPath("userData"), "mcp-auth.json");

function readAll(): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(file(), "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

async function load(key: string): Promise<Entry | null> {
  const sealed = readAll()[key];
  if (typeof sealed !== "string" || !keychainAvailable()) return null;
  try {
    return JSON.parse(await unseal(Buffer.from(sealed, "base64"))) as Entry;
  } catch {
    return null;
  }
}

async function save(key: string, entry: Entry | null): Promise<void> {
  if (entry && !keychainAvailable()) throw new ToolError("The system keychain isn't available, so the sign-in can't be kept safely.");
  const sealed = entry ? (await seal(JSON.stringify(entry))).toString("base64") : null;
  // Read after sealing, so the file is read, changed and written in one go and no other entry's change is lost.
  const all = readAll();
  if (sealed) all[key] = sealed;
  else delete all[key];
  writeFileSync(file(), `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
}

export const { signIn, signOut, signedIn, tokenSource } = oauth({ load, save, open: (url) => shell.openExternal(url), app: "NeuralGTR" });
