import type { CustomTheme } from "./theme";

/**
 * The app's own themes beside plain light and dark (docs/product/web.md#themes): each a light or dark base and the
 * color tokens it changes, as a plugin's theme (`CustomTheme`). Text meets WCAG AA on every surface it sits on; the
 * test holds every pair, so change a color here and run it. Names are in the catalog (`settings.page.palettes`).
 */
const PREFIX = "neuralgtr:";

const theme = (id: string, base: CustomTheme["base"], colors: Record<string, string>): CustomTheme => ({ key: `${PREFIX}${id}`, name: id, base, colors });

export const BUILT_IN_THEMES: readonly CustomTheme[] = [
  theme("paper", "light", { backdrop: "#fdfaf5", background: "#fdfaf5", foreground: "#241e15", sidebar: "#f7f2eb", surface: "#f3eee4", hover: "#ece4d8", border: "#e0d8cb", muted: "#61584a", accent: "#8c3d12", "accent-foreground": "#ffffff", "accent-ink": "#803200", "accent-soft": "#fde1d5", danger: "#b7191c", code: "#f8f4ed", "hl-comment": "#6b6253" }),
  theme("mist", "light", { backdrop: "#f7fafd", background: "#f7fafd", foreground: "#1a2025", sidebar: "#eef3f8", surface: "#e9eff5", hover: "#dee6ee", border: "#d2dae2", muted: "#515b63", accent: "#005a9d", "accent-foreground": "#ffffff", "accent-ink": "#014f8a", "accent-soft": "#d8eafe", danger: "#b7191c", code: "#f1f5f9", "hl-comment": "#5b656d" }),
  theme("sage", "light", { backdrop: "#f7fbf8", background: "#f7fbf8", foreground: "#1a211b", sidebar: "#eef5ef", surface: "#e9f1ea", hover: "#dee8e0", border: "#d2dcd3", muted: "#515d53", accent: "#1b683e", "accent-foreground": "#ffffff", "accent-ink": "#095c34", "accent-soft": "#d9eedf", danger: "#b7191c", code: "#f1f6f1", "hl-comment": "#5b675d" }),
  theme("lavender", "light", { backdrop: "#fbf9fe", background: "#fbf9fe", foreground: "#201e26", sidebar: "#f4f1f8", surface: "#efedf6", hover: "#e7e3ee", border: "#dad7e3", muted: "#5b5764", accent: "#623bab", "accent-foreground": "#ffffff", "accent-ink": "#572e9d", "accent-soft": "#e9e4fe", danger: "#b7191c", code: "#f5f3f9", "hl-comment": "#65616e" }),
  theme("blossom", "light", { backdrop: "#fef8f9", background: "#fef8f9", foreground: "#261c1e", sidebar: "#f9f0f2", surface: "#f6ebed", hover: "#efe1e4", border: "#e4d5d7", muted: "#655558", accent: "#9e174b", "accent-foreground": "#ffffff", "accent-ink": "#900141", "accent-soft": "#fedfe5", danger: "#b7191c", code: "#faf2f4", "hl-comment": "#6f5e61" }),
  theme("contrast-light", "light", { backdrop: "#ffffff", background: "#ffffff", foreground: "#000000", sidebar: "#ffffff", surface: "#f2f2f2", hover: "#e4e4e4", border: "#767676", muted: "#3d3d3d", accent: "#0b3bb3", "accent-foreground": "#ffffff", "accent-ink": "#0b3bb3", "accent-soft": "#e3e9fb", danger: "#a30f0f", code: "#f5f5f5", "hl-comment": "#4d4d4d" }),
  theme("midnight", "dark", { backdrop: "#141b2c", background: "#141b2c", foreground: "#e0e6f2", sidebar: "#0c1221", surface: "#1c2538", hover: "#222c42", border: "#2c3850", muted: "#9fabc4", accent: "#8bbeff", "accent-foreground": "#0e1626", "accent-ink": "#aed1fe", "accent-soft": "#1e3149", danger: "#ff7e79", code: "#0c1221", "hl-comment": "#8d98b1" }),
  theme("slate", "dark", { backdrop: "#1f262b", background: "#1f262b", foreground: "#e2e7ea", sidebar: "#171d21", surface: "#283036", hover: "#2f383f", border: "#3a444b", muted: "#a2acb4", accent: "#74c8e3", "accent-foreground": "#10171c", "accent-ink": "#94daf1", "accent-soft": "#1c404b", danger: "#ff7e79", code: "#171d21", "hl-comment": "#909aa1" }),
  theme("forest", "dark", { backdrop: "#15201a", background: "#15201a", foreground: "#e1e8e4", sidebar: "#0d1611", surface: "#1d2a23", hover: "#23322a", border: "#2e3e35", muted: "#a0afa6", accent: "#77d199", "accent-foreground": "#0e1913", "accent-ink": "#96e2b1", "accent-soft": "#1b3926", danger: "#ff7e79", code: "#0d1611", "hl-comment": "#8d9d94" }),
  theme("plum", "dark", { backdrop: "#231a28", background: "#231a28", foreground: "#eae3ed", sidebar: "#1a111d", surface: "#2e2333", hover: "#362a3c", border: "#423449", muted: "#b3a5b9", accent: "#e29fe5", "accent-foreground": "#1b121f", "accent-ink": "#f0b7f3", "accent-soft": "#402a41", danger: "#ff7e79", code: "#1a111d", "hl-comment": "#a093a7" }),
  theme("ember", "dark", { backdrop: "#231b17", background: "#231b17", foreground: "#eae5e2", sidebar: "#19120f", surface: "#2d2420", hover: "#352c26", border: "#413731", muted: "#b3a8a2", accent: "#f3a768", "accent-foreground": "#1b1410", "accent-ink": "#ffbe8a", "accent-soft": "#442b16", danger: "#ff7e79", code: "#19120f", "hl-comment": "#a19690" }),
  theme("black", "dark", { backdrop: "#000000", background: "#000000", foreground: "#ededed", sidebar: "#000000", surface: "#141414", hover: "#1f1f1f", border: "#2b2b2b", muted: "#a1a1a1", accent: "#ededed", "accent-foreground": "#000000", "accent-ink": "#ffffff", "accent-soft": "#1f1f1f", danger: "#ff6b61", code: "#0c0c0c", "hl-comment": "#8f8f8f" }),
  theme("contrast-dark", "dark", { backdrop: "#000000", background: "#000000", foreground: "#ffffff", sidebar: "#000000", surface: "#161616", hover: "#262626", border: "#8a8a8a", muted: "#d0d0d0", accent: "#ffd84d", "accent-foreground": "#000000", "accent-ink": "#ffe07a", "accent-soft": "#2b2716", danger: "#ff8f87", code: "#0d0d0d", "hl-comment": "#bdbdbd" }),
];

/** The id of a built-in theme's key (what syncs, lib/sync/preferences.ts), or null for a plugin's or none. */
export const builtInId = (t: CustomTheme | null): string | null => (t?.key.startsWith(PREFIX) ? t.key.slice(PREFIX.length) : null);

export const builtInTheme = (id: string): CustomTheme | null => BUILT_IN_THEMES.find((t) => t.key === `${PREFIX}${id}`) ?? null;
