/** The chats' thread (workspace.ts) in the running host: its two calls, what it may call itself, and Code's settings, which have one home. */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { appLocale, chosenLanguage } from "../app-locale.js";
import { CALLS } from "../bridge-calls.js";
import { tellUnsaved } from "../unsaved.js";

import { readFiles } from "./attachments.js";
import { computerKeys } from "./computers.js";
import { addDocuments } from "./documents.js";
import { app, invoke } from "./electron.js";
import { heldKeys } from "./held-keys.js";
import type { openPython } from "./python.js";
import type { codeSettingsIn } from "./settings.js";
import { systemVoice } from "./system-voice.js";
import { openWorkspace } from "./workspace.js";

type Call = (channel: string, arg: unknown) => Promise<unknown>;

export function openChats(o: { door: { origin: string; key: string }; settings: ReturnType<typeof codeSettingsIn>; call: Call; python: Pick<ReturnType<typeof openPython>, "able" | "run" | "stop">; notice: (channel: string, data: unknown) => void }) {
  const keys = computerKeys(() => app.getPath("userData"));
  const workspace = openWorkspace({
    script: path.join(path.dirname(fileURLToPath(import.meta.url)), "app-host-chats.cjs"),
    data: () => ({
      file: path.join(app.getPath("userData"), "chats.db"),
      door: o.door,
      platform: process.platform,
      locale: appLocale(),
      language: chosenLanguage(),
      languages: app.getPreferredSystemLanguages(),
    }),
    // What the app's window may call, but Code's settings, which go through `code`; the other computers' keys, the
    // computer's own voice, and Python, which the window runs.
    call: async (channel, arg) => {
      if (channel === "computers:read") return keys.read();
      if (channel === "computers:write") return keys.write(arg);
      if (channel === "python:able") return o.python.able();
      if (channel === "python:run") return o.python.run(arg as Record<string, unknown>);
      if (channel === "python:stop") return o.python.stop(arg as Record<string, unknown>);
      if (channel === "voice:tell") return o.notice("chat:voice", arg);
      if (channel === "voice:system") return systemVoice((arg ?? {}) as Record<string, unknown>);
      if (!CALLS.has(channel) || channel === "agent:config") throw new Error("Chats can't do that.");
      return heldKeys(channel, await invoke(channel, arg));
    },
    notice: o.notice,
    unsaved: (error) => tellUnsaved("chats", error),
    code: { get: () => ({ settings: o.settings.get().settings, skillsOff: o.settings.get().skillsOff }), change: (c) => o.settings.change(c) },
  });
  return {
    async call(channel: string, arg: unknown): Promise<unknown> {
      if (channel === "chat:state") return workspace.state();
      if (channel === "chat:command") return workspace.command(arg);
      // Files or a folder for a knowledge base, by their paths.
      if (channel === "app:add-documents") return addDocuments((arg ?? {}) as Record<string, unknown>, workspace.command);
      // Files for a chat or a project: the chats' thread keeps the whole of a long document, and a video.
      if (channel === "app:read-files" && (arg as Record<string, unknown> | undefined)?.keep === true)
        return readFiles(arg as Record<string, unknown>, async (id, text) => void (await workspace.command({ type: "attachment.keep", id, text })));
      const answer = await o.call(channel, arg);
      if (channel === "code:set-settings") workspace.codeChanged();
      return answer;
    },
    event: workspace.event,
    welcomed: workspace.welcomed,
    stop: workspace.stop,
  };
}
