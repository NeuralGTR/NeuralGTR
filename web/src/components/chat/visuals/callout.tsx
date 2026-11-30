"use client";

import { useTranslations } from "next-intl";
import { Children, cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { calloutKind, type CalloutKind } from "@/lib/visuals/visuals";

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  children?: HastNode[];
}

const firstText = (n: HastNode | undefined): string => {
  if (!n) return "";
  if (n.type === "text") return n.value ?? "";
  for (const c of n.children ?? []) {
    if (c.type === "text" && !c.value?.trim()) continue;
    return firstText(c);
  }
  return "";
};

const LABELS: Record<CalloutKind, { icon: string; bar: string }> = {
  note: { icon: "i", bar: "#2a78d6" },
  tip: { icon: "✓", bar: "#1baf7a" },
  important: { icon: "!", bar: "#6250d6" },
  warning: { icon: "!", bar: "#eda100" },
  caution: { icon: "!", bar: "#d03b3b" },
};

type P = ReactElement<{ children?: ReactNode }>;

/** Removes the "[!NOTE]" marker from the first paragraph's first text. */
function strip(children: ReactNode): ReactNode {
  let done = false;
  return Children.map(children, (child) => {
    if (done || !isValidElement(child)) return child;
    done = true;
    const p = child as P;
    let first = true;
    const inner = Children.map(p.props.children, (c) => {
      if (!first || typeof c !== "string") return c;
      first = false;
      return c.replace(/^\s*\[!\w+\]\s*/, "");
    });
    return cloneElement(p, {}, inner);
  });
}

/**
 * A blockquote in a reply; one that opens with a GitHub alert marker ([!NOTE], [!TIP],
 * [!IMPORTANT], [!WARNING], [!CAUTION]) becomes a labelled callout.
 */
export function Blockquote({ node, children, ...props }: ComponentProps<"blockquote"> & { node?: HastNode }) {
  const t = useTranslations("chat.callout");
  const kind = calloutKind(firstText(node));
  if (!kind) return <blockquote {...props}>{children}</blockquote>;
  const l = LABELS[kind];
  return (
    <div role="note" className="callout my-4 rounded-xl border border-border bg-surface px-4 py-3" style={{ borderLeft: `3px solid ${l.bar}` }}>
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] text-white" style={{ background: l.bar }} aria-hidden>
          {l.icon}
        </span>
        {t("title", { kind })}
      </div>
      <div className="[&>:first-child]:mt-0 [&>:last-child]:mb-0">{strip(children)}</div>
    </div>
  );
}
