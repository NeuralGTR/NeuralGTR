/**
 * The native app's host (docs/product/desktop-core.md#the-app-host): everything the Electron main process does behind
 * the window, in plain Node. The app starts it with its own Node and talks to it over stdin and stdout (serve.ts).
 * The modules are the main process's own: scripts/build-main.mjs bundles them with electron.ts, screen-system.ts and
 * browser.ts of this folder in place of the ones that need Electron.
 *
 * It trusts the program that started it as the main process trusts its own dialogs, since that program is the window
 * and the dialogs. Nothing else can reach it: stdio has one other end, and the loopback address wants this launch's key.
 */

import { homedir } from "node:os";
import path from "node:path";
import readline from "node:readline";

import type { HostConfig } from "@/lib/agent/node/host-process";
import type { HostEvent, HostView } from "@/lib/agent/protocol";
import type { ChatState } from "@/lib/workspace/protocol";
import { toLine } from "@/lib/workspace/wire";

import { appLocale, chosenLanguage, followLanguage } from "../app-locale.js";
import { EVENTS } from "../bridge-calls.js";
import { tellUnkept } from "../code/browser-dialogs.js";
import { doorFolder, sweepDoor } from "../handover/door.js";
import { installCounting } from "../install-count.js";
import { appendLog, logConsole } from "../log-file.js";
import { syncRemotePolicy } from "../managed-policy.js";
import { useNetwork } from "../network-electron.js";
import { updateFeedUrl } from "../policy.js";
import { startServices, stopServices } from "../services.js";
import { mainLogFile } from "../troubleshooting.js";
import { envFileSettings, startWebServer, type WebServer } from "../web-server.js";
import { installWhatsNew } from "../whats-new.js";

import { appCalls } from "./calls.js";
import { openChats } from "./chats.js";
import { openDoor } from "./door.js";
import { app, configure, invoke, onWindowMessage } from "./electron.js";
import { inPlace, openElsewhere } from "./elsewhere.js";
import { addHandedOver, openHandover } from "./handover.js";
import { askThrough, tell } from "./native.js";
import { readOptions } from "./options.js";
import { openPython } from "./python.js";
import { refresh } from "./screen-system.js";
import { serveApp } from "./serve.js";
import { CODE_SETTINGS, codeSettingsIn } from "./settings.js";
import { whenUnkept } from "./web-view.js";

async function run(): Promise<void> {
  // stdout is the connection: whatever else prints goes to stderr, which the app keeps for its error.
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(process.stderr);
  const options = readOptions(process.argv.slice(2));
  configure(options);
  logConsole(mainLogFile());
  // Where a slow start spends its time, from the start of this process.
  const reached = (part: string) => appendLog(mainLogFile(), "info", `Start: ${part} after ${(performance.now() / 1000).toFixed(1)} s`);
  reached("code");
  // Electron logs these and goes on; Node alone would end every session over one.
  process.on("unhandledRejection", (e) => console.error("Nobody waited for this:", e));

  let server: WebServer | null = null;
  let chats: ReturnType<typeof openChats> | null = null;
  let ending = false;
  const end = (code: number) => {
    if (ending) return;
    ending = true;
    app.emit("before-quit");
    const begun = performance.now();
    const stops = (part: string) => () => appendLog(mainLogFile(), "info", `Stop: ${part} after ${((performance.now() - begun) / 1000).toFixed(1)} s`);
    // The chats first keep what they haven't yet.
    const stopped = Promise.allSettled([chats?.stop().finally(stops("chats")), stopServices().finally(stops("services"))]);
    server?.stop();
    // Its processes end with it, also when this comes first (child.ts).
    void stopped.finally(() => setImmediate(() => process.exit(code)));
  };

  let ready: () => void = () => undefined;
  const started = new Promise<void>((resolve) => (ready = resolve));
  let working = 0;
  let door: { origin: string; key: string } | null = null;
  const settings = codeSettingsIn(path.join(app.getPath("userData"), CODE_SETTINGS), (c: HostConfig) => invoke("agent:config", c));

  const notice = (channel: string, data: unknown) => link.notice(channel, data);
  const python = openPython(notice, (is) => chats?.event("python:able", is));
  const elsewhere = openElsewhere({ notice, event: (ev) => link.event(ev), restarted: () => link.restarted() });

  const link = serveApp(
    {
      view: async () => {
        await started;
        return (await inPlace("agent:snapshot", {})) as HostView;
      },
      command: async (cmd) => {
        await started;
        return inPlace("agent:command", cmd);
      },
      call: async (channel, arg) => {
        await started;
        if (!chats) throw new Error("The app is still starting.");
        return chats.call(channel, arg);
      },
    },
    (line) => write(`${line}\n`),
  );
  askThrough((m) => write(`${toLine(m)}\n`));
  onWindowMessage((channel, data) => {
    if (elsewhere.told(channel, data)) return;
    chats?.event(channel, data);
    // The sessions here go on, but aren't the ones in sight while Code works on another computer.
    if (channel === "agent:event") return elsewhere.on() ? undefined : link.event(data as HostEvent);
    if (channel === "agent:reset") return elsewhere.on() ? undefined : link.restarted();
    if (channel === "agent:rules") {
      const r = data as { projectId: string; rules: string[] };
      settings.keepRules(r.projectId, r.rules);
    }
    // "command" is a clicked notification's, which the preload hears apart from the others.
    if (EVENTS.has(channel) || channel === "command") link.notice(channel, data);
  });

  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => line && link.receive(line));
  lines.on("close", () => end(0));
  process.stdout.on("error", () => end(0));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => end(0));

  // The order is the Electron app's (src/main.ts).
  await followLanguage(() => undefined);
  // Before anything has these files open, and after the hello, which the app waits for only so long: gigabytes take a while.
  sweepDoor(doorFolder(homedir()));
  const failed = await addHandedOver(options.data, options.electronData);
  const handover = openHandover({
    data: options.data,
    electronData: options.electronData,
    home: homedir(),
    failed,
    notice,
    busy: async () => {
      if (working) return true;
      const { replying, streaming } = ((await chats?.call("chat:state", {})) ?? { replying: [], streaming: [] }) as Pick<ChatState, "replying" | "streaming">;
      return replying.length + streaming.length > 0;
    },
    restart: () => end(0),
  });
  const call = appCalls(settings, () => ({ server: door, language: chosenLanguage(), locale: appLocale() }), notice, python, elsewhere, handover);
  // At the first start the welcome is open: this comes after it.
  whenUnkept((why) => void started.then(() => chats?.welcomed()).then(() => tellUnkept(why)));
  reached("handed over data");
  await useNetwork({ ...envFileSettings(), ...process.env });
  reached("network");
  await Promise.race([syncRemotePolicy(), new Promise((r) => setTimeout(r, 5_000))]);
  setInterval(() => void syncRemotePolicy(), 60 * 60 * 1000).unref();
  // Which permissions there are now: macOS applies a new Screen Recording grant only after a restart.
  await refresh().catch((e: unknown) => console.warn(`The app didn't say what it may do: ${e instanceof Error ? e.message : String(e)}`));
  reached("policy and permissions");
  server = await startWebServer((code) => {
    console.error(`The bundled web app stopped (exit code ${code}).`);
    end(1);
  });
  reached("web app");
  await startServices(server, {
    showMain: () => tell("window.show", { session: null }),
    showSession: (session) => tell("window.show", { session: session ?? null }),
    onWork: (w) => {
      working = w.running;
      link.notice("app:work", w);
    },
  }, options.countFeed, options.electronData);
  const feed = updateFeedUrl(options.countFeed, process.platform, process.arch, options.version);
  installCounting(feed?.count ?? null, options.electronData);
  // Every version of this app keeps which one was seen, so one without a record is new.
  installWhatsNew(feed?.notes ?? null, false);
  reached("services");
  await invoke("agent:config", settings.get());
  door = await openDoor(server.answer);
  chats = openChats({ door, settings, call, python, notice: link.notice });
  ready();
  reached("all");
}

run().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  void stopServices().finally(() => process.exit(1));
});
