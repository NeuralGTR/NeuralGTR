import { LogoMark } from "@/components/ui/icons";
import { AppLogo, ProviderLogo } from "@/components/ui/provider-logos";

import type { RIVALS } from "./content";

/**
 * Each product's tile in its own app icon's colours, taken from the icon on its own site (checked 2026-11-30):
 * ChatGPT black on white, Claude's orange mark, opencode white on near-black, LM Studio white on its purple
 * gradient, Ollama black on white, Open Interpreter a light ring on near-black. Marks from the same MIT icon set as
 * the app's provider logos; Open Interpreter's, which isn't in it, is its plain ring logo (`logo/dark.svg` in its
 * repository), drawn here with a thicker line so it reads at this size. Names and logos belong to their owners.
 */
const TILES: Record<string, { background: string; color: string }> = {
  ChatGPT: { background: "#ffffff", color: "#000000" },
  Claude: { background: "var(--site-fill-2)", color: "#d97757" },
  opencode: { background: "#131010", color: "#ffffff" },
  "LM Studio": { background: "linear-gradient(135deg, #6b74ed, #5018c0)", color: "#ffffff" },
  Ollama: { background: "#ffffff", color: "#000000" },
  "Open Interpreter": { background: "#171717", color: "#f5f5f5" },
};

export function RivalMark({ rival, size = 44 }: { rival: (typeof RIVALS)[number] | "neuralgtr"; size?: number }) {
  const box = "flex shrink-0 items-center justify-center rounded-2xl";
  if (rival === "neuralgtr") {
    return (
      // The app icon: a white N on a black tile in both themes (docs/product/web.md, Brand), with a hairline so the
      // tile keeps its edge on the dark theme's cards.
      <span className={`${box} bg-black text-white ring-1 ring-white/15`} style={{ width: size, height: size }}>
        <LogoMark size={Math.round(size * 0.6)} />
      </span>
    );
  }
  const tile = TILES[rival.name] ?? { background: "var(--site-fill-2)", color: "inherit" };
  // The white tiles get a hairline so they keep their edge on the light theme.
  const ring = tile.background === "#ffffff" ? "ring-1 ring-black/10" : "";
  return (
    <span className={`${box} ${ring}`} style={{ width: size, height: size, ...tile }}>
      {rival.logo ? (
        <ProviderLogo kind={rival.logo} size={Math.round(size * 0.55)} />
      ) : rival.app ? (
        <AppLogo name={rival.app} size={Math.round(size * 0.55)} />
      ) : (
        <svg width={Math.round(size * 0.55)} height={Math.round(size * 0.55)} viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      )}
    </span>
  );
}
