/**
 * The app's chats, settings and account in a worker thread of the native app's host (desktop/src/app-host/workspace.ts,
 * docs/product/desktop-core.md#chats-settings-and-accounts). It is a page as far as the app's code can tell, so it has
 * a thread to itself; signing in or out starts a new one, as it loads the page again.
 */

import { parentPort, workerData } from "node:worker_threads";

import { codeSettings, onCodeSettings, setCodeSettings, type CodeSettings } from "@/lib/agent/code-settings";
import { onSkillsOff, setSkillsOff, skillsOff } from "@/lib/agent/skill-settings";
import type { Locale } from "@/messages";

import type { HeadlessWorkspace } from "./headless";
import { throughDoor } from "./page/door";
import { becomePage } from "./page/page";
import type { ChatEvent } from "./protocol";
import { fromLine, toLine } from "./wire";

/** Code's settings are the host's (desktop/src/app-host/settings.ts): sync reads and writes them here. */
export interface CodePart {
  settings: CodeSettings;
  skillsOff: string[];
}

export interface WorkspaceData {
  /** What is kept, in the app's data folder. */
  file: string;
  door: { origin: string; key: string };
  platform: string;
  locale: Locale;
  language: string | null;
  languages: string[];
  code: CodePart;
}

type Answer = { ok: true; value: unknown } | { ok: false; error: string };
export type ToWorkspace =
  | { t: "ask"; id: number; what: "state" | "command"; arg?: unknown }
  | ({ t: "answer"; id: number } & Answer)
  | { t: "event"; channel: string; data: unknown }
  | { t: "code"; code: CodePart }
  | { t: "stop" };
export type FromWorkspace =
  | { t: "ready" }
  | { t: "chat"; ev: ChatEvent }
  | ({ t: "answer"; id: number } & Answer)
  | { t: "call"; id: number; channel: string; arg: unknown }
  | { t: "listen"; channel: string }
  | { t: "code"; code: CodePart }
  /** Why chats and settings can't be saved now, and null when they can again. */
  | { t: "unsaved"; error: string | null }
  /** Everything is saved and it ends: the page asked to start again, or was told to stop. */
  | { t: "closed"; again: boolean };

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function run(): Promise<void> {
  const port = parentPort!;
  const o = workerData as WorkspaceData;
  /** Answers and state may hold what can't be cloned (a function in an unset field): they are JSON on the wire anyway. */
  const post = (m: FromWorkspace) => port.postMessage(toLine(m));
  const waiting = new Map<number, (a: Answer) => void>();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let lastCall = 0;
  let workspace: HeadlessWorkspace | null = null;
  let ended = false;

  const end = (again: boolean) => {
    if (ended) return;
    ended = true;
    workspace?.stop();
    page.close();
    post({ t: "closed", again });
    // Requests and timers of the page would keep the thread going.
    setImmediate(() => process.exit(0));
  };
  const page = becomePage({
    file: o.file,
    languages: o.languages,
    // After what asked for it has finished, as a browser leaves a page.
    reload: () => void setTimeout(end, 0, true),
    request: throughDoor(o.door, o.locale),
    unsaved: (error) => post({ t: "unsaved", error }),
    bridge: {
      platform: o.platform,
      window: "main",
      language: o.language,
      call: (channel, arg) =>
        new Promise((resolve) => {
          const id = ++lastCall;
          waiting.set(id, resolve);
          post({ t: "call", id, channel, arg });
        }),
      on(channel, fn) {
        const all = listeners.get(channel) ?? new Set();
        if (!all.size) post({ t: "listen", channel });
        listeners.set(channel, all.add(fn));
        return () => void all.delete(fn);
      },
    },
  });

  const code = (): CodePart => ({ settings: codeSettings(), skillsOff: [...skillsOff()].sort() });
  let known = "";
  const setCode = (c: CodePart) => {
    known = JSON.stringify({ settings: c.settings, skillsOff: [...c.skillsOff].sort() });
    if (known === JSON.stringify(code())) return;
    setCodeSettings(c.settings);
    setSkillsOff(c.skillsOff);
  };
  setCode(o.code);
  const codeChanged = () => {
    const now = code();
    if (JSON.stringify(now) === known) return;
    known = JSON.stringify(now);
    post({ t: "code", code: now });
  };
  onCodeSettings(codeChanged);
  onSkillsOff(codeChanged);

  port.on("message", (text: string) => {
    const m = fromLine(text) as ToWorkspace;
    switch (m.t) {
      case "answer":
        waiting.get(m.id)?.(m);
        return void waiting.delete(m.id);
      case "event":
        return listeners.get(m.channel)?.forEach((fn) => fn(m.data));
      case "code":
        return setCode(m.code);
      case "stop":
        return end(false);
      case "ask":
        void (async () => (m.what === "state" ? workspace!.state() : await workspace!.command(m.arg)))().then(
          (value) => post({ t: "answer", id: m.id, ok: true, value: value ?? null }),
          (e: unknown) => post({ t: "answer", id: m.id, ok: false, error: words(e) }),
        );
    }
  });

  // Only now: the app's modules look at the page as they load. The other computers' keys can't be kept as a browser keeps
  // them (non-extractable, in IndexedDB), so the host's keychain seals them.
  const { pageReach, setAnywhereReach } = await import("@/lib/pairing/anywhere-client");
  const { setComputerStore } = await import("@/lib/pairing/anywhere-store");
  const { textComputerStore } = await import("@/lib/pairing/saved-computers");
  const { desktopCall } = await import("@/lib/desktop/desktop-bridge");
  const place = { read: () => desktopCall<string | null>("computers:read"), write: (kept: string | null) => desktopCall<void>("computers:write", kept) };
  setComputerStore(textComputerStore(place, (relay) => relay === window.location.origin));
  setAnywhereReach({ ...(await pageReach()), extractable: true });
  const { setPythonPlace } = await import("@/lib/chat/python-runner");
  const { windowPython } = await import("./python");
  setPythonPlace(windowPython());
  // What came from the Electron app and has its home outside the chats' file; Code's settings go on to the host.
  const { takePreferences } = await import("@/lib/handover/preferences");
  takePreferences();
  const { startWorkspace } = await import("./headless");
  workspace = await startWorkspace(
    o.locale,
    (ev) => post({ t: "chat", ev }),
    (e) => {
      // Its last state is on disk; the host starts another.
      console.error("The chats stopped:", e);
      process.exit(1);
    },
  );
  post({ t: "ready" });
}

void run();
