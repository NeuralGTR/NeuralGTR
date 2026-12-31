/**
 * The agent host in NeuralGTR Desktop's background process (docs/product/agent-host.md#where-it-runs). The main
 * process starts it with `utilityProcess.fork` and talks to it over the process's message port:
 * - the window's protocol commands come in, and the host's events go out, through the main process;
 * - the host's calls to the desktop app's tools go to the main process, which runs them with the same handlers and
 *   checks as the window's calls (desktop/src/code/agent-host.ts);
 * - model and web-tool requests go to the bundled web server on loopback, with this launch's secret header and the
 *   This-device connections the main process keeps (decrypted there with the OS keychain), like the window's own.
 *
 * Settings, turned-off skills and projects' permission rules live in the window's storage; the window sends them here when
 * they change, and a rule the host saves ("Always") goes back to the window to be stored.
 *
 * Paired devices (phones.ts) connect here through their relay, so they reach running turns with no window open; the
 * main process keeps the pairings and sends the list, and a new pairing goes back to it to be stored. A device with
 * full access makes its desktop calls as `remote-call`, which the main process answers from a shorter allowlist.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { BrowserHas } from "@/lib/browser/agent-browser";
import { fetchModels, streamCompletion } from "@/lib/chat/api-client";
import { describeAttachments } from "@/lib/chat/image-describe";
import { PROVIDERS_HEADER } from "@/lib/models/providers";
import { SEARCH_HEADER } from "@/lib/search/backends";
import type { PairingOffer, PairingUse } from "@/lib/pairing/channel";
import { ACCESS_LEVELS, type Access, type PhonePairing, type PushTarget } from "@/lib/pairing/pairing";
import { cleanGuestTerms, dayOf, type DayCount } from "@/lib/pairing/guests";
import { DESKTOP_HEADER } from "@/lib/surface";
import { runWebTool } from "@/lib/tools/web-tools";

import { DEFAULT_CODE_SETTINGS, type CodeSettings } from "../code-settings";
import { tidyRules } from "../project-rules";
import { createHost, type AgentHost } from "../host";
import type { HostCommand, HostEvent } from "../protocol";
import { LINK_PORTS } from "@/lib/browser/link";

import { type BrowserLink, browserLink } from "./browser-link";
import { diagnose, type Diagnose } from "./diagnostics";
import { automationStore, fileStore, type Unread, unreadLines, workspaceStore } from "./file-store";
import { WORKSPACES_FILE } from "@/lib/chat/projects";
import { localModelsIn } from "./anywhere";
import { phoneLinks, type GuestUsage, type PhoneLinks } from "./phones";
import type { PushMessage } from "./web-push";
import { quickjs, runScriptInHost } from "./script-engine";
import { setCurrentLocale, translator } from "@/lib/i18n/core";
import { loadLocale, type Locale } from "@/messages";

/** What the window keeps and the host reads. */
export interface HostConfig {
  settings: CodeSettings;
  skillsOff: string[];
  rules: Record<string, string[]>;
}

/** Main process -> host. */
export type ToHost =
  | { t: "init"; origin: string; token: string; dir: string; providers: string | null; search?: string | null; phones: PhonePairing[]; sessionLog?: boolean; /** This computer, as a browser using its models sees it. */ computer?: { name: string; platform: string }; /** What the agent gets of the built-in browser (`browserTools` in desktop/src/code/browser.ts). */ browser?: boolean | BrowserHas }
  /** What the user reads the app in: a session's notes and errors are in it. */
  | { t: "language"; locale: Locale }
  | { t: "command"; id: number; cmd: HostCommand }
  | { t: "snapshot"; id: number }
  /** The app is quitting: answered once every session is written. */
  | { t: "close"; id: number }
  /** The models the bundled server offers with the app's connections, for an app whose window isn't a page. */
  | { t: "models"; id: number }
  | { t: "config"; config: HostConfig }
  /** `search`: the page's search backend header (lib/search/backends.ts), for the web tools. */
  | { t: "providers"; value: string | null; search?: string | null }
  | { t: "phones"; list: PhonePairing[] }
  | { t: "pair"; id: number; relay: string; access: Access; use?: PairingUse; guest?: unknown }
  /** Guests' request counts today, by pairing id, for the owner's list. */
  | { t: "guest-usage"; id: number }
  | { t: "pair-cancel" }
  /** Pairing through the account: the service to keep an offer open on while signed in, or null. */
  | { t: "lobby"; relay: string | null }
  /** The account's browser-link key while signed in (app/api/browser-link), or null: the extension pairs with no code. */
  | { t: "browser-account"; key: string | null }
  /** Attention said a session needs an answer or finished while nobody looked: push it to phones that asked. */
  | { t: "push"; message: PushMessage }
  /** The Help menu's troubleshooting items (docs/operations/troubleshooting.md). */
  | { t: "diagnose"; id: number; ask: Diagnose }
  | { t: "called"; id: number; ok: true; value: unknown }
  | { t: "called"; id: number; ok: false; error: string };

/** Host -> main process. */
export type FromHost =
  | { t: "reply"; id: number; ok: true; value: unknown }
  | { t: "reply"; id: number; ok: false; error: string }
  | { t: "event"; ev: HostEvent }
  | { t: "call"; id: number; channel: string; arg: unknown }
  /** A paired device's call: the main process answers it only from its remote allowlist. */
  | { t: "remote-call"; id: number; channel: string; arg: unknown }
  | { t: "rules"; projectId: string; rules: string[] }
  | { t: "paired"; pairing: PhonePairing }
  /** A phone turned notifications on (its subscription) or off (null), or its subscription expired. */
  | { t: "phone-push"; id: string; push: PushTarget | null }
  /** The offer to list in the account (null: stop listing). */
  | { t: "lobby-offer"; offer: PairingOffer | null }
  /** A browser asked through the account: answered with `called`, the access the person chose or null. */
  | { t: "lobby-ask"; id: number; name: string; code: string; use: PairingUse }
  /** Requests other browsers have running on this computer's models (docs/product/local-anywhere.md): it stays awake for them. */
  | { t: "anywhere"; working: number }
  /** Why sessions can't be saved now, and null when they can again. */
  | { t: "unsaved"; error: string | null }
  /** Sessions or automations that can't be read, and where they are. */
  | { t: "unread"; what: Unread["what"]; ids: string[]; where: string };

/** The host process's line to the one that started it (`process.parentPort`, desktop/src/app-host/child.ts). */
export interface Port {
  on(event: "message", fn: (e: { data: unknown }) => void): void;
  postMessage(message: FromHost): void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function startHostProcess(port: Port): void {
  let host: AgentHost | null = null;
  let phones: PhoneLinks | null = null;
  let userBrowser: BrowserLink | null = null;
  // The key can arrive before init (the main process sends it whenever the sign-in changes).
  let browserKey: string | null = null;
  let config: HostConfig = { settings: DEFAULT_CODE_SETTINGS, skillsOff: [], rules: {} };
  let providers: string | null = null;
  let search: string | null = null;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextCall = 0;
  let working = 0;
  let guestUsage: (GuestUsage & { today: () => Record<string, number> }) | null = null;

  const awaitAnswer = <T>(send: (id: number) => void) =>
    new Promise<T>((resolve, reject) => {
      const id = ++nextCall;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      send(id);
    });
  const ask = <T>(t: "call" | "remote-call", channel: string, arg?: unknown) => awaitAnswer<T>((id) => port.postMessage({ t, id, channel, arg }));
  const call = <T>(channel: string, arg?: unknown) => ask<T>("call", channel, arg);

  const reply = (id: number, work: () => Promise<unknown>) =>
    void work().then(
      (value) => port.postMessage({ t: "reply", id, ok: true, value }),
      (e: unknown) => port.postMessage({ t: "reply", id, ok: false, error: message(e) }),
    );

  function init(m: Extract<ToHost, { t: "init" }>): void {
    providers = m.providers;
    search = m.search ?? null;
    // The page's request code uses paths on its own server ("/api/chat"); here they go to the bundled server, with
    // the secret it requires. Only those requests get it: a full URL to anywhere else goes out as it is.
    const send = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof input !== "string" || !input.startsWith("/")) return send(input, init);
      const headers = new Headers(init?.headers);
      headers.set(DESKTOP_HEADER, m.token);
      if (providers) headers.set(PROVIDERS_HEADER, providers);
      if (search) headers.set(SEARCH_HEADER, search);
      return send(`${m.origin}${input}`, { ...init, headers });
    };
    // What the host prints is in the app's log.
    const unread = (u: Unread) => {
      for (const line of unreadLines(u)) console.warn(line);
      if (u.left.length) port.postMessage({ t: "unread", what: u.what, ids: u.left.map((l) => l.id), where: u.where });
    };
    host = createHost({
      call,
      complete: streamCompletion,
      webTool: runWebTool,
      describe: describeAttachments,
      settings: () => config.settings,
      skillsOff: () => new Set(config.skillsOff),
      rules: {
        read: (projectId) => config.rules[projectId] ?? [],
        write: (projectId, list) => {
          const rules = tidyRules(list);
          config = { ...config, rules: { ...config.rules, [projectId]: rules } };
          port.postMessage({ t: "rules", projectId, rules });
        },
      },
      store: fileStore(path.join(m.dir, "code-sessions"), { log: m.sessionLog === true, unread }),
      unsaved: (error) => port.postMessage({ t: "unsaved", error }),
      // The app's one host owns this folder, so it continues turns a crash or quit cut off (ngtr's hosts share theirs).
      recover: true,
      automations: automationStore(path.join(m.dir, "code-automations.json"), unread),
      workspaces: workspaceStore(path.join(m.dir, WORKSPACES_FILE)),
      browser: m.browser ?? true,
      // The agent's session and worktree tools (docs/product/code.md#session-and-worktree-tools).
      worktrees: true,
      // The user's own browser, through the extension (docs/product/browser-extension.md): the app's port is the first.
      userBrowser: (userBrowser = browserLink({ dir: m.dir, ports: LINK_PORTS.slice(0, 1), name: "NeuralGTR Desktop", client: "NeuralGTR Code" })),
      // Code mode's QuickJS engine, in this Node process only (docs/product/code.md#code-mode).
      runScript: runScriptInHost,
      // Plugins' hooks (docs/product/code.md#plugins) run in the same engine.
      pluginEngine: quickjs,
    });
    userBrowser.setAccountKey(browserKey);
    host.subscribe((ev) => port.postMessage({ t: "event", ev }));
    phones = phoneLinks(host, (pairing) => port.postMessage({ t: "paired", pairing }), (channel, arg) =>
      // The models this computer offers (its bundled server with its connections), for a remote workspace's picker.
      channel === "code:models" ? fetchModels() : ask("remote-call", channel, arg),
      {
        offer: (offer) => port.postMessage({ t: "lobby-offer", offer }),
        ask: async (j) => {
          const access = await awaitAnswer<unknown>((id) => port.postMessage({ t: "lobby-ask", id, ...j }));
          return ACCESS_LEVELS.find((a) => a === access) ?? null;
        },
      },
      (id, push) => port.postMessage({ t: "phone-push", id, push }),
      {
        computer: m.computer ?? { name: "Computer", platform: process.platform },
        models: () => localModelsIn(providers),
        working: (change) => port.postMessage({ t: "anywhere", working: (working += change) }),
        usage: (guestUsage = usageFile(path.join(m.dir, "guest-usage.json"))),
      },
    );
    phones.set(m.phones);
  }

  let language: Locale | undefined;
  port.on("message", (e) => {
    const m = e.data as ToHost;
    switch (m.t) {
      case "init":
        if (!host) init(m);
        return;
      case "language":
        language = m.locale;
        // Only the last one asked for, whichever loads first.
        return void loadLocale(m.locale).then(() => language === m.locale && setCurrentLocale(m.locale));
      case "config":
        config = m.config;
        return;
      case "providers":
        providers = m.value;
        search = m.search ?? null;
        return;
      case "phones":
        return phones?.set(m.list);
      case "pair":
        return reply(m.id, async () => {
          if (!phones) throw new Error("The agent host isn't ready.");
          const guest = m.guest === undefined ? undefined : cleanGuestTerms(m.guest);
          if (guest === null) throw new Error(translator("anywhere")("errors.needName"));
          return phones.pair(m.relay, ACCESS_LEVELS.includes(m.access) ? m.access : "watch", m.use === "models" ? "models" : "code", guest);
        });
      case "guest-usage":
        return reply(m.id, async () => guestUsage?.today() ?? {});
      case "pair-cancel":
        return phones?.cancel();
      case "lobby":
        return phones?.lobby(m.relay);
      case "browser-account":
        browserKey = typeof m.key === "string" && m.key ? m.key : null;
        return userBrowser?.setAccountKey(browserKey);
      case "push":
        return phones?.notify(m.message);
      case "called": {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.ok) p?.resolve(m.value);
        else p?.reject(new Error(m.error));
        return;
      }
      case "command":
        return reply(m.id, async () => {
          if (!host) throw new Error("The agent host isn't ready.");
          await host.load();
          return host.handle(m.cmd);
        });
      case "snapshot":
        return reply(m.id, async () => {
          if (!host) throw new Error("The agent host isn't ready.");
          await host.load();
          return host.snapshot();
        });
      case "close":
        return reply(m.id, async () => host?.close());
      case "models":
        return reply(m.id, () => fetchModels());
      case "diagnose":
        return reply(m.id, () => diagnose(host?.snapshot() ?? null, m.ask));
    }
  });
}

/**
 * Guests' request counts (lib/pairing/guests.ts), in a small file of the host's folder so restarting the app doesn't
 * hand out a fresh day. Only today's counts are kept.
 */
function usageFile(file: string): GuestUsage & { today: () => Record<string, number> } {
  let counts: Record<string, DayCount> = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    for (const [id, c] of Object.entries(raw)) {
      const x = c as Partial<DayCount> | null;
      if (x && typeof x.day === "string" && typeof x.n === "number") counts[id] = { day: x.day, n: x.n };
    }
  } catch {
    // no guests yet
  }
  return {
    get: (id) => counts[id],
    set(id, c) {
      const today = dayOf(Date.now());
      counts = Object.fromEntries(Object.entries({ ...counts, [id]: c }).filter(([, x]) => x.day === today));
      try {
        writeFileSync(file, JSON.stringify(counts), { mode: 0o600 });
      } catch {
        // counted in memory for this run
      }
    },
    today: () => {
      const today = dayOf(Date.now());
      return Object.fromEntries(Object.entries(counts).flatMap(([id, c]) => (c.day === today ? [[id, c.n]] : [])));
    },
  };
}
