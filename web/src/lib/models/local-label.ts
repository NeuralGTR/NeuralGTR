/**
 * How a model running on the person's own computer is named as a connection ("This Mac: name"; lib/models/local-models.ts),
 * and telling such a connection from the others by its label. Kept apart from local-models.ts so the chat's wait line
 * and the browser extension can use it without the desktop bridge.
 */

export const localLabel = (platform: string, name: string) => `${platform === "darwin" ? "This Mac" : "This computer"}: ${name}`.slice(0, 40);

export const isLocalLabel = (label: string) => /^This (Mac|computer): /.test(label);
