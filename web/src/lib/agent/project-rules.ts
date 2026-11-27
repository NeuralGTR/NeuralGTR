/**
 * A project's permission rules (docs/product/desktop.md#permission-rules): one ordered list of "allow …" / "deny …"
 * rules (lib/agent/policy.ts), the first part of the list a call is checked against (then your own rules, then the
 * team's). Kept in this app's own storage on this device, never in the project's `.neuralgtr/` folder, so a repository
 * can't grant itself anything.
 */

import { cleanTarget, formatStatement, fromLegacy, parseStatement, type Effect } from "./policy";

const key = (id: string) => `neuralgtr.code.policy.${id}`;
/** Where the two lists of saved approvals were kept before; read once into the one list. */
const LEGACY = { allow: (id: string) => `neuralgtr.code.rules.${id}`, deny: (id: string) => `neuralgtr.code.deny.${id}` };
export const MAX_RULES = 100;

const listeners = new Set<() => void>();

const strings = (raw: string | null): string[] | null => {
  try {
    const v = JSON.parse(raw ?? "null") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
};

/** Keeps each rule once (its last place, since the last match decides) and drops ones that don't parse. */
export function tidyRules(rules: readonly string[]): string[] {
  const parsed = rules.flatMap((r) => {
    const s = parseStatement(r);
    return s ? [formatStatement(s)] : [];
  });
  return parsed.filter((r, i) => parsed.lastIndexOf(r) === i).slice(-MAX_RULES);
}

export function readRules(projectId: string): string[] {
  try {
    const saved = strings(localStorage.getItem(key(projectId)));
    if (saved) return tidyRules(saved);
    const allow = strings(localStorage.getItem(LEGACY.allow(projectId))) ?? [];
    const deny = strings(localStorage.getItem(LEGACY.deny(projectId))) ?? [];
    return tidyRules(fromLegacy(allow, deny).map(formatStatement));
  } catch {
    return [];
  }
}

export function writeRules(projectId: string, rules: readonly string[]): void {
  try {
    localStorage.setItem(key(projectId), JSON.stringify(tidyRules(rules)));
    localStorage.removeItem(LEGACY.allow(projectId));
    localStorage.removeItem(LEGACY.deny(projectId));
  } catch {
    // storage blocked: rules last until the app closes
  }
  listeners.forEach((fn) => fn());
}

/** Adds a rule the user typed at the end of the list; the rule, or null when the text can't be one (cleanTarget). */
export function addRule(projectId: string, effect: Effect, text: string): string | null {
  const target = cleanTarget(text);
  if (!target) return null;
  const rule = formatStatement({ effect, target });
  writeRules(projectId, [...readRules(projectId), rule]);
  return rule;
}

export function onRules(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
