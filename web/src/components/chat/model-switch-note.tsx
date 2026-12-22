"use client";

import { useTranslations } from "next-intl";

import { formatCost } from "@/lib/chat/chat-usage";
import type { ModelSwitch } from "@/lib/chat/model-switch";

/** Above the composer after another model was picked in a chat (docs/product/web.md#switching-models-in-a-chat), until it answers. */
export function ModelSwitchNote({ change, name }: { change: ModelSwitch | null; name: string }) {
  const t = useTranslations("chat.modelSwitch");
  if (!change) return null;
  const { tokens, where, cost } = change;
  return (
    <p role="status" className="mb-2 px-2 text-xs leading-5 text-muted">
      {where === "local" ? t("local", { name, tokens }) : where === "ours" ? t("ours", { name, tokens }) : cost ? t("priced", { name, tokens, cost: formatCost(cost) }) : t("provider", { name, tokens })}
    </p>
  );
}
