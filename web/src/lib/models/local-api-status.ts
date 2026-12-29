/**
 * The local API for other apps (docs/product/local-models.md#a-local-api-for-other-apps) as the main process reports it
 * (desktop/src/local-models.ts `apiStatus`, desktop/src/local-api-rules.ts), and what Settings makes of it. Pure.
 */

export interface ApiStatus {
  state: { status: "off" } | { status: "starting" | "on"; port: number } | { status: "failed"; port: number; error: "in-use" | "other"; detail: string };
  on: boolean;
  port: number;
  key: string;
  origins: string[];
  url: string;
  keychain: boolean;
}

/** The key as it shows until the user asks to see it. */
export const maskedKey = (key: string) => `${key.slice(0, 15)}${"•".repeat(16)}`;

/** The settings a tool reads from its environment. */
export const apiEnv = (url: string, key: string) => ({
  openai: `OPENAI_BASE_URL=${url}\nOPENAI_API_KEY=${key}`,
  anthropic: `ANTHROPIC_BASE_URL=${url.replace(/\/v1$/, "")}\nANTHROPIC_API_KEY=${key}`,
});
