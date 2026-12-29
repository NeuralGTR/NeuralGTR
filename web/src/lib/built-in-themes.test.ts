import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BUILT_IN_THEMES } from "./built-in-themes";

const css = readFileSync(path.join(__dirname, "../app/[locale]/globals.css"), "utf8");
/** The hex tokens the stylesheet gives a base: what a theme's own colors go on top of. */
function base(kind: "light" | "dark"): Record<string, string> {
  const blocks = [...css.matchAll(kind === "light" ? /^:root \{([^}]*)\}/gm : /^:root\[data-theme="dark"\] \{([^}]*)\}/gm)];
  return Object.fromEntries(blocks.flatMap((b) => [...b[1].matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])));
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const SURFACES = ["backdrop", "background", "sidebar", "surface", "hover", "code"];
const TEXT: Record<string, string[]> = {
  foreground: [...SURFACES, "accent-soft"],
  muted: SURFACES,
  "accent-ink": [...SURFACES, "accent-soft"],
  "accent-foreground": ["accent"],
  danger: ["background", "surface", "code"],
  "good-ink": ["background", "surface"],
  "hl-keyword": ["code"],
  "hl-string": ["code"],
  "hl-number": ["code"],
  "hl-comment": ["code"],
  "hl-title": ["code"],
  "hl-type": ["code"],
  "hl-attr": ["code"],
};

describe.each(BUILT_IN_THEMES.map((t) => [t.name, t] as const))("the %s theme", (_name, theme) => {
  const c = { ...base(theme.base), ...theme.colors };
  it("keeps text readable on everything it sits on (WCAG AA, 4.5:1)", () => {
    const low = Object.entries(TEXT).flatMap(([ink, grounds]) =>
      grounds.map((g) => ({ pair: `${ink} ${c[ink]} on ${g} ${c[g]}`, ratio: contrast(c[ink], c[g]) })).filter((x) => !(x.ratio >= 4.5)),
    );
    expect(low).toEqual([]);
  });
  it("shows its controls (3:1 for the accent fill)", () => {
    expect(contrast(c.accent, c.background)).toBeGreaterThanOrEqual(3);
  });
});

it("holds the high-contrast themes to AAA for text (7:1)", () => {
  for (const t of BUILT_IN_THEMES.filter((x) => x.name.startsWith("contrast"))) {
    for (const ink of ["foreground", "muted", "accent-ink"]) for (const g of SURFACES) expect(contrast(t.colors[ink], t.colors[g])).toBeGreaterThanOrEqual(7);
    expect(contrast(t.colors.border, t.colors.background)).toBeGreaterThanOrEqual(3);
  }
});
