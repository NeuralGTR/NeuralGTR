"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import type { SlashCommand } from "@/lib/agent/commands";
import { onSkillsOff } from "@/lib/agent/skill-settings";
import { selectKey } from "@/lib/i18n/core";
import { chatSkills } from "@/lib/tools/skill-tools";
import { onBrowserSkills } from "@/lib/tools/skill-store";

/** The chat composer's / menu: the skills a chat can use (lib/tools/skill-tools.ts), kept current. Empty when off. */
export function useChatSkills(on: boolean): SlashCommand[] | undefined {
  const t = useTranslations("composer");
  const [items, setItems] = useState<SlashCommand[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () =>
      void chatSkills().then((list) => {
        if (!live) return;
        setItems(
          list.map((s) => ({
            name: s.name,
            description: s.description,
            hint: t("skillHint", { name: s.source === "built-in" ? selectKey(s.name) : "" }),
            kind: "skill" as const,
            source: s.source,
          })),
        );
      });
    load();
    // Skills saved in the desktop app's folders may change outside the page; read them again on focus.
    window.addEventListener("focus", load);
    const offA = onSkillsOff(load);
    const offB = onBrowserSkills(load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
      offA();
      offB();
    };
  }, [on, t]);
  return on && items.length ? items : undefined;
}
