/**
 * Computer access's desktop extras (docs/product/code.md#computer-access): open a page in the browser,
 * read or write the clipboard, take a screenshot, show a notification. host.ts asks the user in the native
 * dialog first (all but `notify`, which only shows text the user can dismiss); this file does the work.
 */

import { Notification, clipboard, shell } from "../app-host/system.js";

import { ToolError, clip, openableUrl } from "./rules.js";
import { displays, refresh, sources } from "../app-host/screen-system.js";
import type { ToolResult } from "./tools.js";

/** Notifications per minute, so a looping model can't flood the screen. */
const NOTIFY_PER_MINUTE = 5;
let notified: number[] = [];

export async function runExtraTool(name: string, a: Record<string, unknown>): Promise<ToolResult> {
  switch (name) {
    case "open_url": {
      const url = openableUrl(a.url);
      if (!url) throw new ToolError("Only http and https pages can be opened.");
      await shell.openExternal(url);
      return { output: `Opened ${url} in the browser.` };
    }
    case "read_clipboard": {
      const text = await clipboard.readText();
      return { output: text ? clip(text, 20_000) : "(the clipboard has no text)" };
    }
    case "write_clipboard": {
      if (typeof a.text !== "string") throw new ToolError("text must be text.");
      await clipboard.writeText(a.text);
      return { output: `Copied ${a.text.length} characters to the clipboard.` };
    }
    case "take_screenshot": {
      await refresh();
      const display = displays()[0];
      if (!display) throw new ToolError("No screenshot: there is no screen.");
      const { width, height } = display.bounds;
      const scale = Math.min(1, 1600 / width);
      const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
      const all = await sources("screen", size);
      const shot = all.find((s) => s.display_id === String(display.id)) ?? all[0];
      if (!shot || shot.thumbnail.isEmpty())
        throw new ToolError("No screenshot: allow NeuralGTR under System Settings → Privacy & Security → Screen Recording, then try again.");
      const image = `data:image/jpeg;base64,${shot.thumbnail.toJPEG(70).toString("base64")}`;
      return { output: `Took a screenshot of the main screen (${size.width}×${size.height}). It's attached for you to look at.`, image };
    }
    case "notify": {
      const now = Date.now();
      notified = notified.filter((t) => now - t < 60_000);
      if (notified.length >= NOTIFY_PER_MINUTE) throw new ToolError("Too many notifications this minute.");
      if (!Notification.isSupported()) throw new ToolError("Notifications aren't available here.");
      notified.push(now);
      const title = String(a.title ?? "NeuralGTR").slice(0, 80);
      const body = String(a.body ?? "").slice(0, 300);
      new Notification({ title, body, silent: false }).show();
      return { output: "Notification shown." };
    }
    default:
      throw new ToolError(`Unknown tool ${name}.`);
  }
}
