import { formatter, translator } from "@/lib/i18n/core";
import type { ManagedPolicy } from "@/lib/managed-policy";

/** What a team's managed policy fixes (docs/product/code.md#managed-policy), a line each, or why it can't be read. */
export function policyLines(policy: ManagedPolicy): string[] {
  const t = translator("settings");
  const format = formatter();
  const all = (items: readonly string[]) => format.list(items, { type: "unit" });
  const none = t("page.policy.none");
  const { modes, commands, tools, providers, rules, remote } = policy;
  const lines = policy.error
    ? [policy.error]
    : [
        modes && t("page.policy.modes", { list: all(modes) }),
        policy.sandbox === "required" && t("page.policy.sandbox"),
        commands.deny.length > 0 && t("page.policy.denied", { list: all(commands.deny) }),
        commands.allow.length > 0 && t("page.policy.allowed", { list: all(commands.allow) }),
        tools.deny.length > 0 && t("page.policy.tools", { list: all(tools.deny) }),
        providers.allow && t("page.policy.providers", { list: providers.allow.length ? all(providers.allow) : none }),
        providers.endpoints && t("page.policy.endpoints", { list: providers.endpoints.length ? all(providers.endpoints) : none }),
        rules.length > 0 && t("page.policy.rules", { list: rules.join("; ") }),
      ].filter((l): l is string => !!l);
  // Team settings from a URL (docs/product/code.md#team-settings-from-a-url): where they come from and how fresh.
  if (remote)
    lines.push(
      remote.note ??
        (remote.fetched
          ? t("page.policy.fetched", { url: remote.url, when: format.dateTime(new Date(remote.fetched), { dateStyle: "medium", timeStyle: "short" }) })
          : t("page.policy.from", { url: remote.url })),
    );
  return lines;
}
