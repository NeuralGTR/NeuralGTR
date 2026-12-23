/** Settings → Code for the native app (commands.ts; docs/product/code.md#settings). What is set comes as `code`. */

import { codeSettings, DEFAULT_CODE_SETTINGS, resetCodeSettings, setCodeSettings, STEP_LIMITS, type CodeSettings } from "@/lib/agent/code-settings";
import { EDITOR_SETUPS } from "@/lib/agent/editor-setup";
import { HOOK_EVENTS, HOOK_EXAMPLES, hookOf, hookRow, type HookRow } from "@/lib/agent/hook-rows";
import { MCP_EXAMPLES, mcpInput, mcpRow, type McpRow } from "@/lib/agent/mcp-rows";
import { parseStatement, withRule } from "@/lib/agent/policy";
import { loadHooks, loadMcpServers, saveMcpServers, saveUserHooks } from "@/lib/agent/sessions";
import { TREE_LIMIT_RANGE } from "@/lib/agent/subagent-tree";
import { translator } from "@/lib/i18n/core";
import { allowedMode, modesFor, type ManagedPolicy } from "@/lib/managed-policy";
import { INSTALL_NGTR } from "@/lib/models/launch-tools";
import { forgetMcpTools } from "@/lib/tools/mcp-tools";

import type { Command } from "./commands";
import { list, object, oneOf, text, type Fields } from "./fields";
import type { CodeHooks, CodeServers, CodeView } from "./protocol";

export function codeView(settings: CodeSettings, policy: ManagedPolicy | null): CodeView {
  return {
    settings,
    modes: modesFor(policy).map((m) => m.id),
    mode: allowedMode(policy, settings.defaultMode),
    rules: settings.rules.flatMap((rule) => {
      const s = parseStatement(rule);
      return s ? [{ rule, effect: s.effect, target: s.target }] : [];
    }),
    steps: STEP_LIMITS,
    depth: TREE_LIMIT_RANGE.depth,
    defaults: { depth: DEFAULT_CODE_SETTINGS.subagentTree.depth, total: DEFAULT_CODE_SETTINGS.subagentTree.total },
    install: INSTALL_NGTR,
    editors: EDITOR_SETUPS,
  };
}

/** A field of a row, which may be empty. */
const typed = (r: Fields, name: string, most = 10_000): string => {
  const v = r[name] ?? "";
  if (typeof v !== "string" || v.length > most) throw new Error(`Not a valid command: ${name}`);
  return v;
};
const rows = (a: Fields) => list(a.rows, "rows", 100).map((r) => object(r, "rows"));

async function servers(): Promise<CodeServers> {
  const l = await loadMcpServers();
  return {
    rows: l.user.map(mcpRow),
    remote: l.user.filter((s) => s.type === "http").map((s) => ({ name: s.name, url: s.url ?? "", signedIn: s.signedIn === true, needsSignIn: s.needsSignIn === true })),
    error: l.userError ? translator("settings")("mcp.fileError", { error: l.userError }) : null,
    examples: MCP_EXAMPLES.map((x) => x.row),
  };
}

const hooks = (user: Parameters<typeof hookRow>[0][], error: string | null): CodeHooks => ({ rows: user.map(hookRow), error, examples: HOOK_EXAMPLES.map(hookRow) });

export const codeCommands: Record<string, Command> = {
  /** Only what changes; each value is checked like the page's own (parseCodeSettings). */
  "code.set": (a) => setCodeSettings(object(a.change, "change") as Partial<CodeSettings>),
  "code.reset": () => resetCodeSettings(),
  "code.rule": (a) => {
    const next = withRule(codeSettings().rules, oneOf(a.effect, ["allow", "deny"] as const, "effect"), text(a.target, "target", 1000));
    if (!next) throw new Error(translator("code")("rulesEditor.aRuleIsA"));
    setCodeSettings({ rules: next });
  },
  "code.rule.remove": (a) => setCodeSettings({ rules: codeSettings().rules.filter((r) => r !== a.rule) }),
  "code.hooks": async (): Promise<CodeHooks> => {
    const h = await loadHooks();
    return hooks(h.user, h.userError ? translator("settings")("hooks.fileError", { error: h.userError }) : null);
  },
  /** Every hook as it should be; one without a command is left out. Answers what was saved. */
  "code.hooks.save": async (a): Promise<CodeHooks> => {
    const all = rows(a).map((r): HookRow => ({ event: oneOf(r.event, HOOK_EVENTS, "event"), tools: typed(r, "tools"), command: typed(r, "command"), timeout: typed(r, "timeout", 20) }));
    return hooks(await saveUserHooks(all.filter((r) => r.command.trim()).map(hookOf)), null);
  },
  "code.mcp": servers,
  /** The same for MCP servers: a bare name among the secrets keeps the value that is stored. */
  "code.mcp.save": async (a): Promise<CodeServers> => {
    const all = rows(a).map(
      (r): McpRow => ({ name: typed(r, "name", 100), type: oneOf(r.type, ["stdio", "http"] as const, "type"), command: typed(r, "command"), args: typed(r, "args"), url: typed(r, "url"), secrets: typed(r, "secrets", 50_000) }),
    );
    await saveMcpServers(all.filter((r) => r.name.trim()).map(mcpInput));
    // Chats list the servers again on their next message (lib/tools/mcp-tools.ts).
    forgetMcpTools();
    return servers();
  },
};
