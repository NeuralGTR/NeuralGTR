/**
 * The local API of this computer's models as its clients see it (docs/product/local-models.md#a-local-api-for-other-apps):
 * where it is, what its key looks like and the models it lists. Shared by `ngtr launch` (desktop/cli/launch-tools.ts)
 * and the VS Code extension (vscode/src/local-api.ts); the server's side is desktop/src/local-api-rules.ts.
 */

export const LOCAL_API_ORIGIN = "http://127.0.0.1:11800";

/** Does this look like a key the local API makes: `ngtr-local-` and 32 random bytes in base64url. */
export const localKeyOk = (key: unknown): key is string => typeof key === "string" && /^ngtr-local-[A-Za-z0-9_-]{43}$/.test(key);

/** The local API's origin from an address someone gave: http on this computer's loopback, with no path but /v1; else null. */
export function localOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const loop = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
    if (u.protocol !== "http:" || !loop || u.username || u.password || u.search || u.hash || !["", "/", "/v1", "/v1/"].includes(u.pathname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export interface LocalApiModel {
  id: string;
  /** The context it runs with, when the API says. */
  context?: number;
  /** The paths it answers; an older app's list doesn't say. */
  endpoints?: string[];
  /** It reads images. */
  vision?: boolean;
}

/** The API's `/v1/models` reply as models; anything else is an empty list. */
export function modelsFrom(body: unknown): LocalApiModel[] {
  const data = body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : [];
  return data.flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const { id, context_length, endpoints, architecture } = m as { id?: unknown; context_length?: unknown; endpoints?: unknown; architecture?: { input_modalities?: unknown } };
    if (typeof id !== "string" || !id) return [];
    return [
      {
        id,
        ...(typeof context_length === "number" && context_length > 0 ? { context: context_length } : {}),
        ...(Array.isArray(endpoints) ? { endpoints: endpoints.filter((e): e is string => typeof e === "string") } : {}),
        ...(Array.isArray(architecture?.input_modalities) && architecture.input_modalities.includes("image") ? { vision: true } : {}),
      },
    ];
  });
}

/**
 * The room kept for the longest answer inside a context window: a quarter of it, at most 32K, leaves the rest for the
 * prompt (Claude Code's own default would leave nothing of a 32K window and refuse every prompt).
 */
export const answerRoom = (context: number) => Math.min(32_000, Math.floor(context / 4));
