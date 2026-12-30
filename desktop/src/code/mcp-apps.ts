/**
 * Whether MCP servers may show their own interfaces (docs/product/code.md#mcp-apps): one switch for chats and Code, off
 * until the user turns it on in Settings, kept here so the page can't show an app while it is off.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app } from "../app-host/system.js";

const file = () => path.join(app.getPath("userData"), "mcp-apps.json");

export function mcpAppsOn(): boolean {
  try {
    return (JSON.parse(readFileSync(file(), "utf8")) as { on?: unknown }).on === true;
  } catch {
    return false;
  }
}

export function setMcpApps(on: boolean): void {
  writeFileSync(file(), JSON.stringify({ on }));
}
