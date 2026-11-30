"use client";

import { useTranslations } from "next-intl";
import { goalLine, type GoalState } from "@/lib/agent/goal";

/** Goal mode's objective and where it stands, above the box (docs/product/desktop.md#goal-mode). Stop ends it too. */
export function GoalBar({ goal }: { goal: GoalState }) {
  const t = useTranslations("code.goalBar");
  const line = goalLine(goal);
  return (
    <div
      aria-live="polite"
      className={`mb-2 rounded-xl border px-3 py-2 text-sm ${line.tone === "active" ? "border-accent" : "border-border"}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={`size-2 shrink-0 rounded-full ${line.tone === "active" ? "animate-pulse bg-accent" : line.tone === "done" ? "bg-[#16a34a]" : "bg-muted"}`} />
        <span className="shrink-0 font-medium">{t("goal")}</span>
        <span className="min-w-0 flex-1 truncate" title={goal.objective}>
          {goal.objective}
        </span>
      </div>
      <p className="mt-0.5 pl-4 text-xs text-muted">{line.status}</p>
    </div>
  );
}
