/**
 * What the native app may call (docs/product/desktop-core.md#what-the-app-calls): what a window of the Electron app may
 * (bridge-calls.ts), and a few calls of the host's own. Anything else is refused.
 */

import path from "node:path";

import { automationWords } from "@/lib/agent/automation-words";
import type { ModelInfo } from "@/lib/chat/api-client";

import { CALLS } from "../bridge-calls.js";
import { troubleshoot } from "../troubleshooting.js";

import { readFiles, withDescribers } from "./attachments.js";
import { app, BrowserWindow, invoke } from "./electron.js";
import { goesThere, inPlace, type openElsewhere } from "./elsewhere.js";
import { openFrames } from "./frames.js";
import { previewFile } from "./preview.js";
import type { openHandover } from "./handover.js";
import type { openPython } from "./python.js";
import { rulesIn } from "./rules.js";
import { openSessionFile, saveSession } from "./session-files.js";
import type { codeSettingsIn } from "./settings.js";
import { skillOf, skillsOf } from "./skills.js";
import { openEngine } from "./engine-pages.js";
import { visualOf } from "./visuals.js";
import { agentsOf, commandAction, commandsOf } from "./slash.js";
import { type Session as WebSession, setWebOrders, takesExtensions, webSaid, whenUnkept } from "./web-view.js";
import { tellUnkept } from "../code/browser-dialogs.js";
import { ENGINE_HAS } from "../code/browser-extension-rules.js";
import { setExtensionHome } from "../code/browser-extensions.js";
import { limitBrowser } from "../code/browser.js";

/** Pages are the browser engine's (docs/product/desktop-core.md#the-browser-engine). The app says so when it starts one. */
const ENGINE = process.env.NEURALGTR_BROWSER_ENGINE === "on";

/** Commands, the view and the settings have their own way in. */
const NOT_CALLS = new Set(["agent:command", "agent:snapshot", "agent:config"]);
/** Dropped files, whose paths the preload gives for a page's drop. */
const ALSO = new Set(["code:stage-dropped"]);

export interface AppInfo {
  /** Where the app's own requests go (door.ts). */
  server: { origin: string; key: string } | null;
  /** The language picked, null for the system's, and the one in use. */
  language: string | null;
  locale: string;
}

export function appCalls(settings: ReturnType<typeof codeSettingsIn>, info: () => AppInfo, notice: (channel: string, data: unknown) => void, python: ReturnType<typeof openPython>, elsewhere?: ReturnType<typeof openElsewhere>, handover?: ReturnType<typeof openHandover>) {
  // The app says it, system by system (docs/operations/security.md#switching-websites-on).
  limitBrowser({ websites: process.env.NEURALGTR_NATIVE_WEBSITES === "on", devtools: ENGINE, extensions: takesExtensions() && (!ENGINE || process.platform === "darwin") });
  whenUnkept(tellUnkept);
  const engine = ENGINE ? openEngine((o) => notice("app:engine", o)) : null;
  // Only on macOS does the system keep the engine to the proxy, whatever an extension does (docs/product/engine-extensions.md).
  if (engine)
    setExtensionHome({
      has: ENGINE_HAS,
      begin: (s, folders) => (s as unknown as WebSession).begin(folders),
      failed: engine.unloaded,
      removed: engine.forget,
    });
  setWebOrders(engine ? engine.ordered : (order) => notice("app:web", order), engine);
  const frames = openFrames({ call: inPlace, notice, file: () => path.join(app.getPath("userData"), "plugin-panels.json"), locale: () => info().locale });
  const own: Record<string, (a: Record<string, unknown>) => unknown> = {
    "app:info": info,
    /** Whether one of the app's windows is in front: no notification then (docs/product/code.md#attention). */
    "app:focused": (a) => {
      BrowserWindow.focused = a.on === true;
    },
    /** Help → Troubleshooting. */
    "app:troubleshoot": (a) => {
      if (!troubleshoot(a.do)) throw new Error("Not a choice.");
    },
    /** Files the user picked, dropped or pasted, ready to go with a message. */
    "app:read-files": readFiles,
    /** A project's file, to be shown in the Files tab. */
    "app:preview": previewFile,
    /** The `/` menu of a project, and what a typed command does. */
    "app:commands": (a) => commandsOf(a, new Set(settings.get().skillsOff)),
    "app:command": (a) => commandAction(a, new Set(settings.get().skillsOff)),
    "app:agents": agentsOf,
    /** A session as a file, whole or fit to share, and a new session from one. */
    "app:session-save": saveSession,
    "app:session-open": openSessionFile,
    /** A project's permission rules, and adding or removing one. */
    "app:rules": rulesIn(settings),
    /** Every skill of a project, also those turned off, and one with its instructions. */
    "app:skills": skillsOf,
    "app:skill": skillOf,
    /** Automations' schedules and times in words, and what a schedule being made means. */
    "app:automations": (a) => automationWords(a),
    /** A chart or a question in a reply, read by the web app's own code and ready to draw. */
    "app:visual": visualOf,
    /** What happened in a page of the built-in browser. */
    "app:web-said": webSaid,
    /** What the browser engine that the window started says. */
    ...(engine ? { "app:engine-said": engine.said } : {}),
    /** Pages of MCP servers and plugins, and what they say. */
    ...frames.calls,
    /** Whether the window can run Python for chats, and what came of it. */
    ...python.calls,
    /** Another computer that Code works on. */
    ...elsewhere?.calls,
    /** Bringing the Electron app's data over. */
    ...handover?.calls,
    "code:plugin-remove": async (a) => {
      const r = (await invoke("code:plugin-remove", a)) as { removed?: boolean };
      if (r.removed) frames.forget(String(a.id));
      return r;
    },
    /** The models, which a page asks its own server for. */
    "code:models": async () => withDescribers((await invoke("code:models", {})) as ModelInfo[]),
    "code:settings": () => settings.get(),
    "code:set-settings": (a) => settings.change(a),
  };
  return async (channel: string, arg: unknown): Promise<unknown> => {
    if (goesThere(channel, arg)) return inPlace(channel, arg);
    if (Object.hasOwn(own, channel)) return own[channel](arg && typeof arg === "object" ? (arg as Record<string, unknown>) : {});
    if (!ALSO.has(channel) && (!CALLS.has(channel) || NOT_CALLS.has(channel))) throw new Error("This app can't do that.");
    return invoke(channel, arg);
  };
}
