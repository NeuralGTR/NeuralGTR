/** The user's hooks as the editor in Settings → Code has them, one row of text fields each (docs/product/code.md#hooks). */

import type { CodeHook } from "./sessions";

export const HOOK_EVENTS: CodeHook["event"][] = ["after_tool", "before_tool", "turn_end"];

export const HOOK_EXAMPLES: CodeHook[] = [
  { event: "after_tool", tools: ["edit_file", "write_file", "multi_edit"], command: 'npx --no-install eslint "$NEURALGTR_FILE"' },
  { event: "turn_end", command: "npm test --silent" },
];

export type HookRow = { event: CodeHook["event"]; tools: string; command: string; timeout: string };

export const hookRow = (h: CodeHook): HookRow => ({ event: h.event, tools: (h.tools ?? []).join(", "), command: h.command, timeout: h.timeout ? String(h.timeout) : "" });

export const hookOf = (r: HookRow): CodeHook => {
  const tools = r.tools
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const timeout = Number(r.timeout);
  return {
    event: r.event,
    command: r.command.trim(),
    ...(tools.length && r.event !== "turn_end" ? { tools } : {}),
    ...(r.timeout.trim() && timeout > 0 ? { timeout } : {}),
  };
};
