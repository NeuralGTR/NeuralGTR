/**
 * NeuralGTR Code's settings for the native app: Settings → Code, the skills turned off and each project's permission
 * rules. In the Electron app the window keeps them in its page's storage; a native window has none, so they are kept
 * here, in `<data>/code-settings.json`, and checked with the page's own rules (web/src/lib/agent/code-settings.ts).
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";

import { parseCodeSettings, type CodeSettings } from "@/lib/agent/code-settings";
import type { HostConfig } from "@/lib/agent/node/host-process";
import { tidyRules } from "@/lib/agent/project-rules";

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => (v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const clean = (v: Fields): HostConfig => ({
  settings: parseCodeSettings(JSON.stringify(v.settings ?? {})),
  skillsOff: [...new Set(strings(v.skillsOff))].slice(0, 1000),
  rules: Object.fromEntries(
    Object.entries(fields(v.rules))
      .map(([project, rules]) => [project, tidyRules(strings(rules))] as const)
      .filter(([, rules]) => rules.length),
  ),
});

export interface SettingsChange {
  /** The settings that change; the others stay. */
  settings?: Partial<CodeSettings>;
  skillsOff?: string[];
  /** The projects whose rules change, each with its whole list. */
  rules?: Record<string, string[]>;
}

/** In the app's data folder. */
export const CODE_SETTINGS = "code-settings.json";

/** `use` hears the settings each time they change, before the change is answered. */
export function codeSettingsIn(file: string, use: (c: HostConfig) => Promise<unknown>) {
  let now: HostConfig;
  try {
    now = clean(fields(JSON.parse(readFileSync(file, "utf8"))));
  } catch {
    now = clean({});
  }
  const save = (next: HostConfig) => {
    // Written beside it and moved over it: a crash halfway never loses a deny rule.
    writeFileSync(`${file}.new`, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(`${file}.new`, file);
    now = next;
  };
  return {
    get: (): HostConfig => now,
    async change(v: unknown): Promise<HostConfig> {
      const c = fields(v);
      save(
        clean({
          settings: { ...now.settings, ...fields(c.settings) },
          skillsOff: c.skillsOff === undefined ? now.skillsOff : c.skillsOff,
          rules: { ...now.rules, ...fields(c.rules) },
        }),
      );
      await use(now);
      return now;
    },
    /** The agent saved a rule the user chose with "Always": it has it already. */
    keepRules(project: string, rules: string[]): void {
      save(clean({ ...now, rules: { ...now.rules, [project]: rules } }));
    },
  };
}
