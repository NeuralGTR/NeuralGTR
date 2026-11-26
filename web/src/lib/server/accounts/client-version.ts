/**
 * Which app versions this server still answers (docs/models/api.md#the-web-apps-routes). The desktop app and `ngtr`
 * are installed separately and call the service's `/api/*` routes (account, sync, schedules, shared chats, chat)
 * long after a deploy, so an old copy must be told to update rather than fail in a confusing way. They name
 * themselves in the User-Agent: `NeuralGTR-Desktop/<version>` (desktop/src/account-rules.ts) and
 * `NeuralGTR-ngtr/<version>` (desktop/cli/ngtr.ts). Browsers are never refused: a tab is reloaded onto the new build
 * (lib/app-version.ts). Pure, so it is tested.
 */

export type ClientKind = "desktop" | "ngtr";

const NAMES: Record<ClientKind, string> = { desktop: "NeuralGTR Desktop", ngtr: "ngtr" };
const UA = /\bNeuralGTR-(Desktop|ngtr)\/(\d+)\.(\d+)\.(\d+)\b/;

type Version = [number, number, number];

const parse = (v: string): Version | null => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

const older = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** `NEURALGTR_MIN_CLIENT`, e.g. `desktop=0.2.0,ngtr=0.2.0`: the oldest version of each client still answered. */
export function parseMinClients(value: string | undefined): Partial<Record<ClientKind, Version>> {
  const out: Partial<Record<ClientKind, Version>> = {};
  for (const part of (value ?? "").split(",")) {
    const [k, v] = part.split("=").map((s) => s?.trim() ?? "");
    const version = v ? parse(v) : null;
    if ((k === "desktop" || k === "ngtr") && version) out[k] = version;
  }
  return out;
}

/** The message for a client older than its minimum, or null when it may go on (browsers, unknown or dev builds). */
export function clientTooOld(userAgent: string | null, min: Partial<Record<ClientKind, Version>>): string | null {
  const m = UA.exec(userAgent ?? "");
  if (!m) return null;
  const kind: ClientKind = m[1] === "Desktop" ? "desktop" : "ngtr";
  const need = min[kind];
  if (!need || older([Number(m[2]), Number(m[3]), Number(m[4])], need) >= 0) return null;
  const how = kind === "desktop" ? "Update the app (it checks for updates on its own, or download the latest)" : "Update it (npm install -g the latest ngtr)";
  return `This version of ${NAMES[kind]} (${m[2]}.${m[3]}.${m[4]}) is too old for this server, which needs ${need.join(".")} or newer. ${how}.`;
}
