/**
 * Messages as text, for the native app's host and its chats' thread (docs/product/desktop-core.md#the-app-host): JSON in which
 * bytes travel as `{ "$bytes": "<base64>" }`, in every direction.
 */

export function toLine(message: unknown): string {
  return JSON.stringify(message, function (this: Record<string, unknown>, key, value: unknown) {
    // As it was before a Buffer turned itself into JSON.
    const raw = this[key];
    if (raw instanceof Uint8Array) return { $bytes: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("base64") };
    return value;
  });
}

export const fromLine = (line: string): unknown =>
  JSON.parse(line, (_key, value: unknown) => {
    const bytes = value && typeof value === "object" ? (value as { $bytes?: unknown }).$bytes : undefined;
    return typeof bytes === "string" ? new Uint8Array(Buffer.from(bytes, "base64")) : value;
  });
