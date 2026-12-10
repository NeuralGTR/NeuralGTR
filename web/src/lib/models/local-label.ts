/**
 * How a model running on the person's own computer is named as a connection ("This Mac: name"; lib/models/local-models.ts),
 * and telling such a connection from the others by its label. Kept apart from local-models.ts so the chat's wait line
 * and the browser extension can use it without the desktop bridge.
 */

export const localLabel = (platform: string, name: string) => `${platform === "darwin" ? "This Mac" : "This computer"}: ${name}`.slice(0, 40);

export const isLocalLabel = (label: string) => /^This (Mac|computer): /.test(label);

export const LOCAL_PREFIX = "local";

/** A stable connection id for a local model (providers.ts wants 6-20 lowercase letters and digits). */
export function localConnectionId(modelId: string): string {
  let h = 2166136261;
  for (const ch of modelId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${LOCAL_PREFIX}${h.toString(36)}`;
}
