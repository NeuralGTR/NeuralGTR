/**
 * How a model running on the person's own computer is named as a connection ("This Mac: name"; lib/models/local-models.ts),
 * and telling such a connection from the others by its label. Kept apart from local-models.ts so the chat's wait line
 * and the browser extension can use it without the desktop bridge.
 */

import { parseExternalId } from "@/lib/models/providers";

export const localLabel = (platform: string, name: string) => `${platform === "darwin" ? "This Mac" : "This computer"}: ${name}`.slice(0, 40);

export const isLocalLabel = (label: string) => /^This (Mac|computer): /.test(label);

export const LOCAL_PREFIX = "local";

/** Whether a model id is one running on this computer through the app (`localConnectionId`). */
export const isLocalModel = (id: string | undefined) => !!parseExternalId(id)?.connectionId.startsWith(LOCAL_PREFIX);

/** A stable connection id for a local model (providers.ts wants 6-20 lowercase letters and digits). */
export function localConnectionId(modelId: string): string {
  let h = 2166136261;
  for (const ch of modelId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${LOCAL_PREFIX}${h.toString(36)}`;
}

/** What a model of the user's own says for itself (local-custom.ts), where the app would send its general setting. */
export interface OwnSampling {
  temperature?: number;
  maxTokens?: number;
}
let own: Readonly<Record<string, OwnSampling>> = {};

/** The user's own local models' settings by model id, as the desktop app last said. */
export function setOwnSampling(next: Record<string, OwnSampling>): void {
  own = next;
}

export function ownSampling(chatModelId: string): OwnSampling {
  const p = isLocalModel(chatModelId) ? parseExternalId(chatModelId) : null;
  return (p && own[p.model]) || {};
}

/** Which local connections, by label, are loaded now, as the desktop app last said; null where nothing has said (a browser, ngtr). */
let states: Readonly<Record<string, boolean>> | null = null;
const listeners = new Set<() => void>();

export function setLocalStates(next: Record<string, boolean>): void {
  states = next;
  for (const l of listeners) l();
}

/** Whether the local model with this label is loaded and ready; undefined when the app hasn't said. */
export const localReady = (label: string | undefined): boolean | undefined => (label ? states?.[label] : undefined);

export function onLocalStates(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
