/**
 * A team's managed policy (docs/product/desktop.md#managed-policy), as the web app's code sees it. The desktop app's
 * main process reads and checks the admin's file (desktop/src/managed-policy.ts, the format's one parser) and
 * enforces it on every tool call; it hands the parsed policy to the agent host (the `code:managed-policy` call), the
 * bundled server (`NEURALGTR_MANAGED_POLICY`) and the page. Here it hides what the policy turns off, clamps the
 * permission mode and drops providers it doesn't allow; its rules join the end of the one allow/deny list
 * (lib/agent/policy.ts). Without the desktop app there is no policy.
 */

import { hiddenBy, policyList, teamStatements } from "@/lib/agent/policy";
import { MODES, type Mode } from "@/lib/agent/tools";
import { translator } from "@/lib/i18n/core";

export interface ManagedPolicy {
  commands: { allow: string[]; deny: string[] };
  modes: Mode[] | null;
  sandbox: "required" | null;
  tools: { deny: string[] };
  /** Permission rules in the shared vocabulary ("allow command(npm test)", "deny mcp__*"). */
  rules: string[];
  providers: { allow: string[] | null; endpoints: string[] | null };
  error?: string;
  /** When the team's settings come from a URL: where, when last fetched, and why the last fetch failed (shown in Settings). */
  remote?: { url: string; fetched: string | null; note?: string };
}

const list = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

const remoteOf = (v: unknown): { remote?: ManagedPolicy["remote"] } => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.url !== "string") return {};
  return { remote: { url: o.url, fetched: typeof o.fetched === "string" ? o.fetched : null, ...(typeof o.note === "string" ? { note: o.note } : {}) } };
};

/**
 * The policy from the desktop app (an IPC answer or an env var), or null for none. It was checked where it was read;
 * this only guards the shape, and anything that doesn't fit fails closed to the locked policy.
 */
export function readPolicy(v: unknown): ManagedPolicy | null {
  const t = translator("settings");
  if (v === null || v === undefined || v === "") return null;
  let o: unknown = v;
  if (typeof v === "string") {
    try {
      o = JSON.parse(v);
    } catch {
      o = undefined;
    }
  }
  const r = (o && typeof o === "object" ? o : {}) as Record<string, Record<string, unknown> | unknown>;
  const commands = (r.commands ?? {}) as Record<string, unknown>;
  const tools = (r.tools ?? {}) as Record<string, unknown>;
  const providers = (r.providers ?? {}) as Record<string, unknown>;
  const allow = list(commands.allow);
  const deny = list(commands.deny);
  const toolDeny = list(tools.deny);
  const rules = r.rules === undefined ? [] : list(r.rules);
  const modes = r.modes === null ? null : list(r.modes);
  if (!allow || !deny || !toolDeny || !rules || (r.modes !== null && !modes)) return { ...LOCKED, error: t("policy.unreadable") };
  return {
    commands: { allow, deny },
    modes: modes as Mode[] | null,
    sandbox: r.sandbox === "required" ? "required" : null,
    tools: { deny: toolDeny },
    rules,
    providers: { allow: providers.allow === null ? null : (list(providers.allow) ?? []), endpoints: providers.endpoints === null ? null : (list(providers.endpoints) ?? []) },
    ...(typeof r.error === "string" ? { error: r.error } : {}),
    ...remoteOf(r.remote),
  };
}

const LOCKED: ManagedPolicy = {
  commands: { allow: [], deny: ["*"] },
  modes: ["plan"],
  sandbox: "required",
  tools: { deny: ["*"] },
  rules: [],
  providers: { allow: [], endpoints: [] },
};

/** Whether the policy turns this tool off whatever its arguments (never offered, never run). */
export function toolOff(policy: ManagedPolicy | null, name: string): boolean {
  return !!policy && (!!policy.error || !!hiddenBy(policyList({ project: [], user: [], team: teamStatements(policy) }), name));
}

/** The mode a session runs in: its own when the policy allows it, else the policy's first allowed one. */
export function allowedMode(policy: ManagedPolicy | null, mode: Mode): Mode {
  if (!policy?.modes || policy.modes.includes(mode)) return mode;
  return policy.modes.includes("ask") ? "ask" : policy.modes[0];
}

/** The permission modes to offer in pickers: the ones the policy allows. */
export const modesFor = (policy: ManagedPolicy | null) => MODES.filter((m) => !policy?.modes || policy.modes.includes(m.id));

/** Why the policy doesn't allow a provider connection, or null: its kind, then (for a custom endpoint) its origin. */
export function providerRefusal(policy: ManagedPolicy | null, c: { kind: string; baseUrl: string; label?: string }): string | null {
  const t = translator("settings");
  if (!policy) return null;
  const name = c.label || c.kind;
  if (policy.error) return policy.error;
  if (policy.providers.allow && !policy.providers.allow.includes(c.kind)) return t("policy.provider", { name });
  if (c.kind === "custom" && policy.providers.endpoints) {
    let origin = "";
    try {
      origin = new URL(c.baseUrl).origin;
    } catch {
      // not a URL: not allowed
    }
    if (!policy.providers.endpoints.includes(origin)) return t("policy.endpoint", { endpoint: origin || c.baseUrl });
  }
  return null;
}
