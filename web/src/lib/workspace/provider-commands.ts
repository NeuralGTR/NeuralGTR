/**
 * Providers and the search engine, for the native app's settings (commands.ts; docs/product/providers.md). Keys go in
 * and never come back: a list says only how each key ends.
 */

import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { providerTile } from "@/components/ui/brands";
import type { Workspace } from "@/hooks/use-workspace";
import { deviceConnections } from "@/lib/models/device-providers";
import { importSetup, removeConnection, saveConnection, tryConnection, withoutConnection, type ConnectionDraft } from "@/lib/models/edit-connection";
import { listAccountConnections } from "@/lib/models/provider-api";
import { keyHint, PROVIDER_KINDS, PROVIDERS, type AccountConnection, type DeviceConnection } from "@/lib/models/providers";
import { parseExtra } from "@/lib/models/model-options";
import { exportConfig } from "@/lib/models/workspace-config";
import { loadAccountSearch, removeAccountSearch, saveAccountSearch } from "@/lib/search/account-search";
import { normalizeSearchBackend, SEARCH_BACKENDS } from "@/lib/search/backends";
import { deviceSearchBackend, setDeviceSearchBackend } from "@/lib/search/device-search";

import type { Command } from "./commands";
import { bool, oneOf, text, type Fields } from "./fields";

const KEPT = ["account", "device"] as const;
const words = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : "");

/** Far more than a setup file has. */
const MAX_SETUP_FILE = 4_000_000;

/** A file the user picked in the window's own dialog. */
function place(v: unknown): string {
  const file = text(v, "path", 4096);
  if (!path.isAbsolute(file)) throw new Error("Not a valid command: path");
  return file;
}

/** Connections and the search engine can be kept in the account: signed in, and not turned off in Your data. */
const providersInAccount = ({ user, features }: Workspace) => !!user && !features.off("providers");

/** A saved connection without its secrets. */
function view(c: AccountConnection | DeviceConnection, where: (typeof KEPT)[number]) {
  const { id, kind, label, baseUrl, models } = c;
  const hint = "key" in c ? keyHint(c.key) : c.keyHint;
  const headers = "headerNames" in c ? c.headerNames : Object.keys(("headers" in c && c.headers) || {});
  return { id, kind, label, baseUrl, models, where, keyHint: hint, headerNames: headers ?? [] };
}

const draft = (a: Fields): ConnectionDraft => ({
  ...(a.id === undefined ? {} : { id: text(a.id, "id", 200) }),
  kind: oneOf(a.kind, PROVIDER_KINDS, "kind"),
  label: words(a.label, 200),
  baseUrl: words(a.baseUrl, 4000),
  key: words(a.key),
  models: words(a.models),
  headers: words(a.headers),
  where: oneOf(a.where, KEPT, "where"),
  ...(a.was === undefined ? {} : { was: oneOf(a.was, KEPT, "was") }),
});

export const providerCommands: Record<string, Command> = {
  /** What can be connected, and what is. The account's list can fail while this computer's still shows. */
  providers: async (_a, { now }) => {
    let account: AccountConnection[] = [];
    let error: string | null = null;
    if (providersInAccount(now())) {
      try {
        account = await listAccountConnections();
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    return {
      kinds: await Promise.all(PROVIDER_KINDS.map(async (kind) => ({ kind, ...PROVIDERS[kind], tile: await providerTile(kind) }))),
      connections: [...account.map((c) => view(c, "account")), ...deviceConnections().map((c) => view(c, "device"))],
      error,
    };
  },
  "provider.save": async (a, { now }) => {
    await saveConnection(draft(a));
    now().chat.refreshModels();
  },
  "provider.test": (a) => tryConnection(draft(a)),
  "provider.remove": async (a, { now }) => {
    const id = text(a.id, "id", 200);
    await removeConnection(id, oneOf(a.where, KEPT, "where"));
    now().chat.setSettings((s) => withoutConnection(s, id));
    now().chat.refreshModels();
  },

  /**
   * Writes the model setup to the file the user picked. `keys`: with this computer's keys in it, when they ask for that; they
   * go from here to the file, which only the user can read, and never to the window.
   */
  "models.setup.export": async (a, { now }) => {
    const to = place(a.path);
    const keys = bool(a.keys, "keys");
    const account = providersInAccount(now()) ? await listAccountConnections() : [];
    const file = exportConfig([...account, ...deviceConnections()], now().chat.settings, keys);
    // A file that is there keeps its mode when it is written over.
    if (keys) await chmod(to, 0o600).catch(() => {});
    await writeFile(to, file, keys ? { mode: 0o600 } : {});
  },
  /** Adds what such a file has; answers what to say. */
  "models.setup.import": async (a, { now }) => {
    const from = place(a.path);
    if ((await stat(from)).size > MAX_SETUP_FILE) throw new Error("That isn't a NeuralGTR model setup file.");
    const file = await readFile(from, "utf8");
    const account = providersInAccount(now()) ? await listAccountConnections() : [];
    const { settings, said } = importSetup(file, now().chat.settings, account);
    now().chat.setSettings((s) => ({ ...s, modelOptions: settings.modelOptions, helperModel: settings.helperModel }));
    now().chat.refreshModels();
    return said;
  },
  /** What is wrong with raw request fields as typed; null when nothing is. */
  "models.extra.check": (a) => {
    const read = parseExtra(text(a.text, "text", 20_000));
    return typeof read === "string" ? read : null;
  },

  /** What the chats search the web with (docs/product/search.md#search-backends): null is our own search. */
  "search.engine": async (_a, { now }) => {
    const device = deviceSearchBackend();
    const account = providersInAccount(now()) ? await loadAccountSearch().catch(() => null) : null;
    return {
      kinds: SEARCH_BACKENDS,
      engine: device
        ? { kind: device.kind, hint: device.kind === "searxng" ? device.url : keyHint(device.key), where: "device" }
        : account && { kind: account.kind, hint: account.hint, where: "account" },
    };
  },
  "search.engine.set": async (a, { now }) => {
    const toAccount = bool(a.account, "account") && providersInAccount(now());
    const old = deviceSearchBackend();
    const none = a.kind === null;
    // A key kept on this device moves to the account without being typed again.
    const kept = old && old.kind === a.kind && "key" in old ? old.key : undefined;
    const engine = none ? null : normalizeSearchBackend({ kind: a.kind, url: a.url, key: a.key || kept });
    if (!none && !engine) throw new Error("Not a valid command: search engine");
    if (toAccount) {
      if (engine) await saveAccountSearch(engine);
      else await removeAccountSearch();
    }
    // The account's engine is used only while this device keeps none.
    setDeviceSearchBackend(toAccount ? null : engine);
  },
};
