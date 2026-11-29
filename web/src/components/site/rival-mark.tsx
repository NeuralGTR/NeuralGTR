import { LogoMark } from "@/components/ui/icons";
import { AppLogo, ProviderLogo } from "@/components/ui/provider-logos";

import type { RIVALS } from "./content";

/**
 * A product's mark in the comparison, from the same MIT icon set as the app's provider logos (OpenAI for ChatGPT,
 * Anthropic for Claude, and opencode's and LM Studio's own). Names and logos belong to their owners.
 */
export function RivalMark({ rival, size = 44 }: { rival: (typeof RIVALS)[number] | "neuralgtr"; size?: number }) {
  const box = "flex shrink-0 items-center justify-center rounded-2xl";
  if (rival === "neuralgtr") {
    return (
      <span className={`${box} bg-[var(--site-text)] text-[var(--site-bg)]`} style={{ width: size, height: size }}>
        <LogoMark size={Math.round(size * 0.6)} />
      </span>
    );
  }
  return (
    <span className={`${box} bg-[var(--site-fill-2)]`} style={{ width: size, height: size }}>
      {rival.logo ? <ProviderLogo kind={rival.logo} size={Math.round(size * 0.55)} /> : rival.app && <AppLogo name={rival.app} size={Math.round(size * 0.55)} />}
    </span>
  );
}
