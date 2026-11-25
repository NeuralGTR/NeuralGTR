/**
 * A project's saved command rules (docs/product/desktop.md#saved-approvals): commands allowed without asking, and
 * commands never run. Kept in this app's own storage on this device, never in the project's `.neuralgtr/` folder, so a
 * repository can't grant itself anything. They only ever apply to sandboxed commands: computer access asks every time.
 */

import { cleanRule } from "./tools";

export type RuleKind = "allow" | "deny";

const KEYS: Record<RuleKind, (projectId: string) => string> = {
  allow: (id) => `neuralgtr.code.rules.${id}`,
  deny: (id) => `neuralgtr.code.deny.${id}`,
};

const listeners = new Set<() => void>();

export function readRules(projectId: string, kind: RuleKind): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEYS[kind](projectId)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function writeRules(projectId: string, kind: RuleKind, rules: readonly string[]): void {
  try {
    localStorage.setItem(KEYS[kind](projectId), JSON.stringify([...new Set(rules)].slice(0, 100)));
  } catch {
    // storage blocked: rules last until the app closes
  }
  listeners.forEach((fn) => fn());
}

/** Adds a rule the user typed; the cleaned rule, or null when it can't be one (cleanRule). */
export function addRule(projectId: string, kind: RuleKind, text: string): string | null {
  const rule = cleanRule(text);
  if (rule) writeRules(projectId, kind, [...readRules(projectId, kind), rule]);
  return rule;
}

export function onRules(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
