/** What Settings → Code → Plugins says of a plugin, on the page and in the native app. */

import { formatter, translator } from "@/lib/i18n/core";

import type { PluginInfo } from "./plugins";

const t = translator("settings");

/** What it adds, in one line; null when that is nothing. */
export function pluginAdds(p: PluginInfo): string | null {
  const a = p.adds;
  if (!a) return null;
  const format = formatter();
  const names = (list: string[]) => ({ count: list.length, names: format.list(list, "unit") });
  const parts = [
    a.hooks.length ? t("plugins.addsHooks", names(a.hooks)) : "",
    a.themes.length ? t("plugins.addsThemes", names(a.themes)) : "",
    a.buttons.length ? t("plugins.addsButtons", names(a.buttons)) : "",
    a.commands.length ? t("plugins.addsCommands", names(a.commands.map((c) => `/${c}`))) : "",
    a.panels.length ? t("plugins.addsPanels", names(a.panels)) : "",
  ].filter(Boolean);
  return parts.length ? t("plugins.adds", { what: format.list(parts, "unit") }) : null;
}

/** Where it is from, exactly; `full` is the integrity or the whole commit. */
export function pluginSource(p: PluginInfo): { text: string; full: string } {
  const s = p.source;
  if (!s) return { text: t("plugins.yourFolder", { dir: p.dir }), full: p.dir };
  if (s.kind === "npm") return { text: t("plugins.fromNpm", { name: s.name, version: s.version }), full: s.integrity };
  const ref = s.ref && !/^[0-9a-f]{40,64}$/.test(s.ref) ? s.ref : "none";
  return { text: t("plugins.fromGit", { repository: s.url.replace(/^https:\/\/|\.git$/g, ""), commit: s.commit.slice(0, 7), ref }), full: `${s.url}\n${s.commit}` };
}
