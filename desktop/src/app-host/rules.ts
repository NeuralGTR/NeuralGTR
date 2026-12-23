/**
 * A project's permission rules for the native app's overview (docs/product/desktop-core.md#the-inspector), read and
 * changed by the web app's own rules (web/src/lib/agent/policy.ts), as its Inspector does.
 */

import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { parseStatement, rulesOwner, withRule } from "@/lib/agent/policy";
import { translator } from "@/lib/i18n/core";

import { invoke } from "./electron.js";
import type { codeSettingsIn } from "./settings.js";

/** The project's rules in order, after one is added at the end (`add`) or taken out (`remove`). */
export const rulesIn = (settings: ReturnType<typeof codeSettingsIn>) => async (a: Record<string, unknown>) => {
  const project = ((await invoke("code:projects", {})) as CodeProject[]).find((p) => p.id === a.project);
  if (!project) throw new Error("There is no such project.");
  const id = rulesOwner(project);
  const rules = () => settings.get().rules[id] ?? [];
  if (a.add !== undefined) {
    const { effect, target } = (a.add ?? {}) as Record<string, unknown>;
    if ((effect !== "allow" && effect !== "deny") || typeof target !== "string" || target.length > 1000) throw new Error("Not a rule.");
    const next = withRule(rules(), effect, target);
    if (!next) throw new Error(translator("code")("rulesEditor.aRuleIsA"));
    await settings.change({ rules: { [id]: next } });
  } else if (a.remove !== undefined) await settings.change({ rules: { [id]: rules().filter((r) => r !== a.remove) } });
  return rules().flatMap((rule) => {
    const s = parseStatement(rule);
    return s ? [{ rule, ...s }] : [];
  });
};
