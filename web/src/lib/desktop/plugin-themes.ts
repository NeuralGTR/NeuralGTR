import type { PluginInfo } from "@/lib/agent/plugins";
import { builtInId } from "@/lib/built-in-themes";
import type { CustomTheme } from "@/lib/theme";

/** The themes of the turned-on plugins (docs/product/code.md#plugins), for Settings beside our own. */
export const themesOf = (plugins: readonly PluginInfo[]): CustomTheme[] =>
  plugins.flatMap((p) => (p.approved ? (p.themes ?? []).map((t): CustomTheme => ({ key: `${p.id}/${t.id}`, name: t.name, base: t.base, colors: t.colors })) : []));

/** The theme in use, once the plugins are known: as its plugin has it now, or none when the plugin is off or lost it. */
export function currentTheme(chosen: CustomTheme | null, themes: readonly CustomTheme[]): CustomTheme | null {
  if (!chosen || builtInId(chosen)) return chosen;
  const now = themes.find((t) => t.key === chosen.key) ?? null;
  return JSON.stringify(now) === JSON.stringify(chosen) ? chosen : now;
}
