/**
 * Whether MCP servers may show their own interfaces (docs/product/code.md#mcp-apps): one switch for chats and Code, off
 * until the user turns it on in Settings, kept here so the page can't show an app while it is off.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, type Event, type WebContents, type WebContentsWillFrameNavigateEventParams } from "electron";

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

/**
 * A page written for a frame (an app's, a preview's) stays in it: its policy can't stop it from sending itself to
 * another address, which would carry what it was shown away, or reach the app's own server.
 */
export function keepFramesInPlace(contents: WebContents): void {
  contents.on("will-frame-navigate", (e: Event<WebContentsWillFrameNavigateEventParams>) => {
    if (!e.isMainFrame && e.frame?.url === "about:srcdoc" && !e.url.startsWith("about:srcdoc")) e.preventDefault();
  });
}
