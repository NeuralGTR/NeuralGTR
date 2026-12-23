import { deviceConnections, setDeviceConnections } from "@/lib/models/device-providers";
import { deleteAccountConnection, saveAccountConnection, testConnection, type TestResult } from "@/lib/models/provider-api";
import { MAX_CONNECTIONS, normalizeConnection, PROVIDERS, type AccountConnection, type ProviderKind } from "@/lib/models/providers";
import { parseConfig } from "@/lib/models/workspace-config";
import type { ChatSettings } from "@/types/chat";

/**
 * Adding, changing, testing and removing a provider connection (docs/product/providers.md), for Settings → Models and
 * the native app: on this device or in the account, and moved between the two. A key that isn't typed again is kept.
 */

export type Kept = "account" | "device";

/** A connection as its form has it. */
export interface ConnectionDraft {
  id?: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  /** "" keeps the one saved. */
  key: string;
  /** Model names, separated by commas. */
  models: string;
  /** One `Name: value` a line. */
  headers: string;
  where: Kept;
  /** Where the connection being edited is kept now (moving it removes it there). */
  was?: Kept;
}

export const headerText = (h: Record<string, string> | undefined) =>
  Object.entries(h ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

/** Saves the form. Gives the account's connection when it went there; throws the words to show. */
export async function saveConnection(draft: ConnectionDraft): Promise<AccountConnection | null> {
  const device = deviceConnections();
  const fields = { id: draft.id, kind: draft.kind, label: draft.label, baseUrl: draft.baseUrl, key: draft.key, models: draft.models };
  const editing = draft.was === draft.where;
  if (draft.where === "account") {
    const saved = await saveAccountConnection({ ...fields, headers: draft.headers, keepHeaders: editing && !draft.headers.trim() });
    if (draft.was === "device") setDeviceConnections(device.filter((d) => d.id !== saved.id));
    return saved;
  }
  const c = normalizeConnection({ ...fields, headers: draft.headers }, { requireKey: !PROVIDERS[draft.kind].keyOptional && !editing });
  const old = device.find((d) => d.id === c.id);
  const next = { ...c, key: c.key || old?.key || "" };
  setDeviceConnections(old ? device.map((d) => (d.id === c.id ? next : d)) : [...device, next]);
  if (draft.was === "account" && draft.id) await deleteAccountConnection(draft.id);
  return null;
}

/** Lists the form's models to check it works, with the saved key when none is typed. */
export function tryConnection(draft: ConnectionDraft): Promise<TestResult> {
  const old = draft.was === "device" ? deviceConnections().find((d) => d.id === draft.id) : undefined;
  return testConnection({
    connection: {
      id: draft.id,
      kind: draft.kind,
      label: draft.label,
      baseUrl: draft.baseUrl,
      key: draft.key || old?.key || "",
      headers: draft.headers || headerText(old?.headers),
    },
  });
}

export async function removeConnection(id: string, where: Kept): Promise<void> {
  if (where === "account") await deleteAccountConnection(id);
  else setDeviceConnections(deviceConnections().filter((d) => d.id !== id));
}

/** The settings without a removed connection's models: their options, and the helper model when it was one. */
export function withoutConnection(settings: ChatSettings, id: string): ChatSettings {
  const prefix = `ext:${id}:`;
  return {
    ...settings,
    modelOptions: Object.fromEntries(Object.entries(settings.modelOptions).filter(([m]) => !m.startsWith(prefix))),
    helperModel: settings.helperModel.startsWith(prefix) ? "" : settings.helperModel,
  };
}

/**
 * Adds what a model setup file (workspace-config.ts) has: its new providers on this device (they move to the account from
 * their form), its helper model and its models' options. Gives the settings with them and what to say; throws the words to
 * show when it isn't such a file.
 */
export function importSetup(text: string, settings: ChatSettings, account: AccountConnection[]): { settings: ChatSettings; said: string } {
  const parsed = parseConfig(text);
  const here = deviceConnections();
  const known = new Set([...account, ...here].map((c) => c.id));
  const fresh = parsed.providers.filter((p) => !known.has(p.id));
  const added = fresh.slice(0, Math.max(0, MAX_CONNECTIONS - known.size));
  setDeviceConnections([...here, ...added]);
  const options = Object.keys(parsed.modelOptions).length;
  const noKey = added.filter((p) => !p.key && !PROVIDERS[p.kind].keyOptional).length;
  const said = [
    `Imported ${added.length} provider${added.length === 1 ? "" : "s"} and ${options} model setting${options === 1 ? "" : "s"}.`,
    noKey ? `${noKey} need${noKey === 1 ? "s" : ""} a key: edit to add it.` : "",
    ...parsed.skipped,
  ];
  return {
    settings: {
      ...settings,
      modelOptions: { ...settings.modelOptions, ...parsed.modelOptions },
      helperModel: parsed.helperModel ?? settings.helperModel,
    },
    said: said.filter(Boolean).join(" "),
  };
}
